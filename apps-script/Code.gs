// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// WIM-Assistant backend — Google Apps Script
// Paste this entire file into Code.gs at script.google.com
// ============================================================

// Runtime values come from Config.gs and Apps Script Properties.
// Keep service-role and model-provider credentials out of source.
// ============================================================

// ------------------------------------------------------------
// Main entry point — the website POSTs questions here
// ------------------------------------------------------------
function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const question = (body.question || '').trim();
    if (!question) return jsonResponse({ error: 'No question provided' });

    // Context the frontend sends: the pinned point, and (if in India)
    // its resolved admin. Used to answer numeric questions from data.
    const requestContext = {
      lat: body.lat,
      lon: body.lon,
      state: body.state,
      district: body.district,
    };

    // 0. Numeric questions are answered from measured data, not prose.
    //    composeAnswerContext (Compose.gs) routes to a tool and returns
    //    the measured figures with their sources. May be empty.
    const grounding = composeAnswerContext(question, requestContext);

    // 1. Retrieve relevant chunks (semantic+keyword if possible,
    //    keyword-only otherwise)
    const results = searchDocuments(question);

    // 2. Nothing in the corpus. If a tool DID answer, compose from the
    //    measured data alone. Otherwise log the gap and say so.
    if (!results || results.length === 0) {
      if (grounding.hadTool) {
        var toolAnswer = generateAnswer(question, '', grounding.toolContext);
        var p = grounding.raw && grounding.raw.primary;
        return jsonResponse({
          answer: toolAnswer,
          tier: 'measured',
          category: 'data',
          source: p ? p.source : 'WIM data',
        });
      }
      logPendingReview(question);
      return jsonResponse({
        answer:
          "I don't have information on this yet in my curated sources. " +
          'Your question has been logged and will be reviewed so the ' +
          'knowledge base can grow.',
        tier: 'pending',
        category: detectCategory(question),
        source: null,
      });
    }

    // 3. Generate a grounded answer with Claude
    const context = results
      .map(function (r, i) {
        return '[' + (i + 1) + '] (' + (r.source_title || 'Untitled') +
          (r.page ? ', p. ' + r.page : '') + ')\n' + r.content;
      })
      .join('\n\n');
    const top = results[0];
    const answer = generateAnswer(question, context, grounding.toolContext);

    return jsonResponse({
      answer: answer,
      tier: grounding.hadTool ? 'measured' : (top.content_tier || 'curated'),
      category: top.domain_category || detectCategory(question),
      source: grounding.hadTool && grounding.raw.primary
        ? grounding.raw.primary.source + ' + ' + (top.source_title || 'corpus')
        : (top.source_title || 'Internal document'),
    });
  } catch (err) {
    return jsonResponse({ error: String(err) });
  }
}

// ------------------------------------------------------------
// Retrieval
// ------------------------------------------------------------
function searchDocuments(question) {
  const embedding = COHERE_API_KEY ? getEmbedding(question, 'search_query') : null;

  if (embedding) {
    return callRpc('hybrid_search', {
      query_text: question,
      query_embedding: embedding,
      match_count: 5,
    });
  }
  // Fallback: keyword-only (no dummy vectors — they corrupt ranking)
  return callRpc('keyword_search', {
    query_text: question,
    match_count: 5,
  });
}

function callRpc(fnName, payload) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + fnName, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: 'Bearer ' + SUPABASE_KEY,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  const parsed = JSON.parse(res.getContentText());
  return Array.isArray(parsed) ? parsed : [];
}

// ------------------------------------------------------------
// Embeddings (Cohere embed-multilingual-v3.0, 1024-dim — matches
// the vector(1024) column). Multilingual: a Kannada/Hindi question
// can match English documents.
// inputType: 'search_query' for questions,
//            'search_document' for corpus chunks at ingestion time.
// ------------------------------------------------------------
function getEmbedding(text, inputType) {
  try {
    const res = UrlFetchApp.fetch('https://api.cohere.com/v1/embed', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + COHERE_API_KEY },
      payload: JSON.stringify({
        model: 'embed-multilingual-v3.0',
        texts: [text],
        input_type: inputType,
      }),
      muteHttpExceptions: true,
    });
    const parsed = JSON.parse(res.getContentText());
    return parsed.embeddings && parsed.embeddings[0] ? parsed.embeddings[0] : null;
  } catch (err) {
    return null; // fail soft -> caller falls back to keyword search
  }
}

// ------------------------------------------------------------
// Answer generation (Claude)
// ------------------------------------------------------------
function generateAnswer(question, context, toolContext) {
  var systemPrompt =
    'You are WIM-Assistant, the intelligence layer of a Water Intelligence ' +
    'Modeling framework. You explain, retrieve, and cite. You do NOT ' +
    'estimate, guess, or recall numbers from your own knowledge.\n' +
    'RULES FOR NUMBERS: (a) Every quantity must come from the MEASURED ' +
    'DATA block or a cited context passage. If neither has it, say WIM ' +
    'does not currently hold that figure; never supply a number from ' +
    'your own knowledge. (b) When MEASURED DATA gives a primary value ' +
    'and alternatives, give the primary first with its source, then the ' +
    'alternatives with theirs; do not hide that sources differ. ' +
    '(c) State source, and where given method, year and confidence, for ' +
    'every figure: "748 mm (IMD gridded, 2023)" not "about 750 mm". ' +
    '(d) If the provenance note says sources are for different years and ' +
    'not comparable, say so rather than presenting a disagreement. ' +
    '(e) Never collapse a range or uncertainty into one confident number.\n' +
    'RULES FOR EVERYTHING ELSE: (1) Be concise and factual. (2) If the ' +
    'context only partially answers, say exactly what is missing. ' +
    '(3) If the question concerns policy, law, or governance, add one ' +
    'sentence advising the reader to verify against the current official ' +
    'source, since policies change. (4) Reply in the same language the ' +
    'question was asked in (English, Hindi, or Kannada). (5) Explain ' +
    'concepts freely from the context passages. (6) Write in plain prose ' +
    'and simple lines. Do NOT use markdown formatting: no asterisks, no ' +
    'bold markers, no hash symbols. For lists, put each item on its own ' +
    'line starting with a dash.';

  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    GEMINI_MODEL + ':generateContent?key=' + GEMINI_API_KEY;

  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{
        parts: [{ text:
          (toolContext ? 'MEASURED DATA:\n' + toolContext + '\n\n' : '') +
          'CONTEXT PASSAGES:\n' + (context || '(none)') +
          '\n\nQuestion: ' + question }]
      }],
      generationConfig: { maxOutputTokens: 2048, temperature: 0.2 },
    }),
    muteHttpExceptions: true,
  });

  if (res.getResponseCode() !== 200) {
    Logger.log('Gemini error ' + res.getResponseCode() + ': ' + res.getContentText());
    return 'Unable to generate an answer right now. Please try again.';
  }

  var parsed = JSON.parse(res.getContentText());
  try {
    return parsed.candidates[0].content.parts[0].text;
  } catch (e) {
    return 'Unable to generate an answer right now. Please try again.';
  }
}

// ------------------------------------------------------------
// Gap logging (the "learn continuously" loop)
// ------------------------------------------------------------
function logPendingReview(question) {
  UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/pending_reviews', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: 'Bearer ' + SUPABASE_KEY,
      Prefer: 'return=minimal',
    },
    payload: JSON.stringify({
      question: question,
      status: 'pending',
      domain_category: detectCategory(question),
    }),
    muteHttpExceptions: true,
  });
}

function detectCategory(question) {
  if (/polic|govern|law|act|regulation|rule|compliance|tribunal|authority/i.test(question)) {
    return 'governance';
  }
  return 'technical';
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================
// ADMIN FUNCTIONS — run these manually from the Apps Script
// editor (select the function in the toolbar dropdown, press Run).
// They are NOT reachable from the public website.
// ============================================================

// ------------------------------------------------------------
// testSetup — run this FIRST after filling in the config.
// Checks each connection and logs a pass/fail report
// (View > Logs, or the Execution log panel).
// ------------------------------------------------------------
function testSetup() {
  Logger.log('--- WIM-Assistant setup test ---');

  // Supabase
  var rows = callRpc('keyword_search', { query_text: 'fluoride limit', match_count: 3 });
  Logger.log('Supabase keyword_search: ' + (rows.length > 0
    ? 'OK (' + rows.length + ' rows, top: "' + rows[0].source_title + '")'
    : 'FAILED or empty — check SUPABASE_URL / service_role key, and that 02_security_and_fallback.sql was run'));

  // Claude
  var ans = generateAnswer('What is the fluoride limit?',
    'The permissible limit of fluoride in drinking water per IS 10500 is 1.0 mg/L.');
  Logger.log('Claude API: ' + (ans && ans.indexOf('Unable to generate') === -1
    ? 'OK ("' + ans.substring(0, 80) + '...")'
    : 'FAILED — check CLAUDE_API_KEY'));

  // Cohere (optional)
  if (COHERE_API_KEY) {
    var emb = getEmbedding('test', 'search_query');
    Logger.log('Cohere embeddings: ' + (emb && emb.length === 1024
      ? 'OK (1024 dims)'
      : 'FAILED — check COHERE_API_KEY'));
  } else {
    Logger.log('Cohere embeddings: skipped (no key set — keyword-only mode)');
  }

  Logger.log('--- test complete ---');
}

// ------------------------------------------------------------
// ingestDocument — loads one document into the corpus.
// Edit the values inside, then run it from the editor.
// Chunks the text, embeds each chunk (if Cohere key present),
// and inserts rows into the documents table.
// ------------------------------------------------------------
function ingestDocument() {
  // ==== EDIT THESE, THEN RUN ====
  var text = 'PASTE THE FULL DOCUMENT TEXT HERE';
  var meta = {
    doc_type: 'technical',            // technical | policy | report ...
    language: 'en',                   // en | hi | kn
    source_title: 'Document Title Here',
    topic: 'topic keywords here',
    content_tier: 'curated',          // curated | web_verified
    domain_category: 'technical',     // technical | governance | general
  };
  // ==============================

  var chunks = chunkText(text, 3200, 400); // ~800 tokens, ~100 overlap
  var inserted = 0;

  for (var i = 0; i < chunks.length; i++) {
    var row = {
      content: chunks[i],
      doc_type: meta.doc_type,
      language: meta.language,
      source_title: meta.source_title,
      page: i + 1, // chunk index as a stand-in for page
      topic: meta.topic,
      content_tier: meta.content_tier,
      domain_category: meta.domain_category,
    };
    if (COHERE_API_KEY) {
      var emb = getEmbedding(chunks[i], 'search_document');
      if (emb) row.embedding = JSON.stringify(emb);
      Utilities.sleep(700); // stay under Cohere trial rate limits
    }
    var res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/documents', {
      method: 'post',
      contentType: 'application/json',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: 'Bearer ' + SUPABASE_KEY,
        Prefer: 'return=minimal',
      },
      payload: JSON.stringify(row),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() === 201) inserted++;
    else Logger.log('Chunk ' + (i + 1) + ' failed: ' + res.getContentText());
  }
  Logger.log('Ingested ' + inserted + '/' + chunks.length + ' chunks of "' + meta.source_title + '"');
}

// Split text into overlapping chunks on paragraph/sentence
// boundaries where possible.
function chunkText(text, maxChars, overlapChars) {
  text = text.replace(/\r\n/g, '\n').trim();
  if (text.length <= maxChars) return [text];

  var chunks = [];
  var start = 0;
  while (start < text.length) {
    var end = Math.min(start + maxChars, text.length);
    if (end < text.length) {
      // prefer to break at a paragraph, else sentence, else space
      var slice = text.substring(start, end);
      var breakAt = Math.max(
        slice.lastIndexOf('\n\n'),
        slice.lastIndexOf('. ')
      );
      if (breakAt > maxChars * 0.5) end = start + breakAt + 1;
    }
    chunks.push(text.substring(start, end).trim());
    if (end >= text.length) break;
    start = end - overlapChars;
  }
  return chunks.filter(function (c) { return c.length > 0; });
}

function diagnoseClaudeError() {
  var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': CLAUDE_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    payload: JSON.stringify({
      model: 'claude-sonnet-4-6',
      max_tokens: 50,
      messages: [{ role: 'user', content: 'Say OK' }],
    }),
    muteHttpExceptions: true,
  });
  Logger.log('HTTP status: ' + res.getResponseCode());
  Logger.log('Response: ' + res.getContentText());
}

function listGeminiModels() {
  var res = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models?key=' + GEMINI_API_KEY,
    { muteHttpExceptions: true }
  );
  var d = JSON.parse(res.getContentText());
  if (!d.models) { Logger.log('Error: ' + res.getContentText()); return; }
  d.models.forEach(function (m) {
    if ((m.supportedGenerationMethods || []).indexOf('generateContent') !== -1) {
      Logger.log(m.name);
    }
  });
}

// ============================================================
// INDIA DATA ENDPOINT  — add to Code.gs  (CORRECTED)
//
// The browser resolves the district and sends it here; this only
// queries data.gov.in, which is the part the browser cannot do
// (no CORS headers).
//
// Do NOT reverse geocode server-side: Apps Script uses shared
// Google IPs, so BigDataCloud bans them and Nominatim rate-limits
// them. Both were tried and both failed for that reason.
//
// If Code.gs already has a doGet, REPLACE it with this one.
// After adding: Deploy > Manage deployments > pencil > New version.
// ============================================================
function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (p.action === 'india') {
      return jsonResponse(getIndiaData(p.state, p.district));
    }
    if (p.action === 'admin' || p.action === 'queue' || p.action === 'adddist') {
      if (!legacyAdminPanelEnabled_()) {
        return HtmlService.createHtmlOutput('Legacy admin panel disabled.');
      }
      if (p.action === 'admin')   return adminPanel_(p.pass);
      if (p.action === 'queue')   return adminQueue_(p.pass, p.loc);
      if (p.action === 'adddist') return adminAddDistrict_(p);
    }
    return jsonResponse({ status: 'WIM-Assistant backend live' });
  } catch (err) {
    return jsonResponse({ error: String(err) });
  }
}

// Assemble every registered Indian dataset for a state + district.
function getIndiaData(state, district) {
  if (!state) return { available: false, reason: 'no state supplied' };

  var loc = { state: state, district: district || '' };
  var out = { available: true, state: state, district: district || '' };
  var got = 0;

  // A failure in one dataset must not take down the others.
  DGI_DATASETS.forEach(function (ds) {
    try {
      var r = ds.summarise(loc);
      if (r) {
        for (var k in r) out[k] = r[k];
        got++;
      }
    } catch (err) {
      Logger.log('India dataset ' + ds.id + ' failed: ' + err);
    }
  });

  if (!got) {
    out.available = false;
    out.reason = 'no dataset had records for ' +
      (district ? district + ', ' : '') + state;
  }
  return out;
}

// Test the India pipeline directly, without the website.
function testIndiaData() {
  var cases = [
    ['Karnataka', 'Hassan'],
    ['Karnataka', 'Yadgir'],
    ['Karnataka', 'Bengaluru Urban'],
    ['Kerala', 'Kottayam'],
    ['Rajasthan', 'Jaipur']
  ];
  cases.forEach(function (c) {
    var r = getIndiaData(c[0], c[1]);
    Logger.log(c[1] + ', ' + c[0] + ' -> ' + JSON.stringify(r));
  });
}

// India pipeline test (state + district, not coordinates).
function testIndiaDistricts() {
  var cases = [
    ['Karnataka', 'Hassan'],
    ['Karnataka', 'Yadgir'],
    ['Karnataka', 'Bengaluru Urban'],
    ['Kerala', 'Kottayam'],
    ['Rajasthan', 'Jaipur']
  ];
  cases.forEach(function (c) {
    var r = getIndiaData(c[0], c[1]);
    Logger.log(c[1] + ', ' + c[0] + ' -> ' + JSON.stringify(r));
  });
}

// Isolate where the India path diverges from yesterday's working call.
function diagnoseIndiaPath() {
  var year = String(new Date().getFullYear() - 1);
  Logger.log('Year the registry is asking for: ' + year);
  Logger.log('Key present: ' + (DATAGOVIN_API_KEY ? 'yes' : 'NO — this is the problem'));
  Logger.log('Registry entries: ' +
    (typeof DGI_DATASETS === 'undefined' ? 'DGI_DATASETS UNDEFINED' : DGI_DATASETS.length));

  // A. yesterday's proven function
  var a = fetchDistrictRainfall('Karnataka', 'Hassan', year, 2000);
  Logger.log('A fetchDistrictRainfall: ' +
    (a ? a.records.length + ' records (total ' + a.total + ')' : 'NULL'));

  // B. the new generic query, same parameters
  var b = queryDgi('6c05cd1b-ed59-40c2-bc31-e314f39c6971', {
    State: 'Karnataka',
    District: 'Hassan',
    Year: year,
    Agency_name: 'IMD GRID MODEL'
  }, 2000);
  Logger.log('B queryDgi: ' +
    (b ? (b.records || []).length + ' records (total ' + b.total + ')' : 'NULL'));

  // C. same again but without the agency filter
  var c = queryDgi('6c05cd1b-ed59-40c2-bc31-e314f39c6971', {
    State: 'Karnataka',
    District: 'Hassan',
    Year: year
  }, 2000);
  Logger.log('C queryDgi, no agency filter: ' +
    (c ? (c.records || []).length + ' records' : 'NULL'));

  // D. what the registry entry itself returns
  if (typeof DGI_DATASETS !== 'undefined' && DGI_DATASETS.length) {
    var ds = DGI_DATASETS[0];
    Logger.log('D registry id: ' + ds.id + ', resource: ' + ds.resource);
    var r = ds.summarise({ state: 'Karnataka', district: 'Hassan' });
    Logger.log('D summarise returned: ' + JSON.stringify(r));
  }
}
