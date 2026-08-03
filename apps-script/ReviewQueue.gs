// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// WIM-Assistant — Review Queue (ReviewQueue.gs)
// Add this as a SECOND file in the same Apps Script project:
// editor > Files panel > + > Script > name it "ReviewQueue".
// It shares the config constants from Code.gs automatically.
//
// This closes the "learn continuously" loop:
//   unanswered question -> Sheet -> Claude drafts -> you approve
//   -> answer joins the corpus (with embedding) as web_verified.
//
// WORKFLOW (all run from the editor's function dropdown):
//   1. setupReviewSheet()      - run ONCE, creates the Sheet
//   2. syncPendingToSheet()    - pulls new pending questions in
//   3. draftAnswersForPending()- Claude drafts candidate answers
//   4. (you) open the Sheet, edit "Final Answer" if needed,
//      type APPROVE or REJECT in the Decision column
//   5. processApprovals()      - pushes approvals into the corpus
// ============================================================

const REVIEW_SHEET_NAME = 'WIM-Assistant Review Queue';

// ------------------------------------------------------------
// 1. One-time setup: creates the spreadsheet and headers.
//    The Sheet URL is printed in the log — bookmark it.
// ------------------------------------------------------------
function setupReviewSheet() {
  const existing = getReviewSheet_(true);
  if (existing) {
    Logger.log('Sheet already exists: ' + existing.getParent().getUrl());
    return;
  }
  const ss = SpreadsheetApp.create(REVIEW_SHEET_NAME);
  const sh = ss.getSheets()[0];
  sh.setName('Queue');
  sh.getRange(1, 1, 1, 9).setValues([[
    'ID', 'Question', 'Category', 'Drafted Answer',
    'Final Answer (edit this)', 'Source Title', 'Decision (APPROVE/REJECT)',
    'Status', 'Created',
  ]]).setFontWeight('bold');
  sh.setFrozenRows(1);
  sh.setColumnWidths(2, 4, 320);
  Logger.log('Review sheet created: ' + ss.getUrl());
}

function getReviewSheet_(quiet) {
  const files = DriveApp.getFilesByName(REVIEW_SHEET_NAME);
  if (files.hasNext()) {
    return SpreadsheetApp.open(files.next()).getSheetByName('Queue');
  }
  if (!quiet) throw new Error('Run setupReviewSheet() first.');
  return null;
}

// ------------------------------------------------------------
// 2. Pull pending questions from Supabase into the Sheet
//    (skips ones already present).
// ------------------------------------------------------------
function syncPendingToSheet() {
  const sh = getReviewSheet_();
  const res = UrlFetchApp.fetch(
    SUPABASE_URL + '/rest/v1/pending_reviews?status=eq.pending&select=*&order=created_at.asc',
    {
      headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
      muteHttpExceptions: true,
    }
  );
  const rows = JSON.parse(res.getContentText());
  if (!Array.isArray(rows)) { Logger.log('Fetch failed: ' + res.getContentText()); return; }

  const existingIds = sh.getLastRow() > 1
    ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().flat().map(String)
    : [];

  let added = 0;
  rows.forEach(function (r) {
    if (existingIds.indexOf(String(r.id)) !== -1) return;
    sh.appendRow([
      r.id, r.question, r.domain_category || 'general',
      r.draft_answer || '', '', '', '', 'pending', r.created_at,
    ]);
    added++;
  });
  Logger.log('Synced ' + added + ' new question(s). Total pending in sheet: ' +
    (sh.getLastRow() - 1));
}

// ------------------------------------------------------------
// 3. Draft answers with Claude for rows that don't have one.
//    Drafts are candidates from the model's general knowledge —
//    the Sheet marks them for YOUR verification. Nothing enters
//    the corpus until you approve.
// ------------------------------------------------------------
function draftAnswersForPending() {
  const sh = getReviewSheet_();
  if (sh.getLastRow() < 2) { Logger.log('Queue is empty.'); return; }
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, 9).getValues();

  let drafted = 0;
  for (let i = 0; i < data.length; i++) {
    const [id, question, category, draft, , , , status] = data[i];
    if (status !== 'pending' || draft) continue;

    const prompt =
      'A water-information assistant could not answer this user question ' +
      'from its curated corpus:\n\n"' + question + '"\n\n' +
      'Draft a concise, factual candidate answer (under 200 words) from ' +
      'established water-sector knowledge. If the question involves ' +
      'policy/regulation, state which official source the reviewer should ' +
      'verify against (e.g. the relevant IS code, CPHEEO manual, or ' +
      'ministry notification). If the question is outside the water ' +
      'domain or unanswerable, reply exactly: OUT_OF_SCOPE';

    const answer = callClaude_(prompt);
    if (answer) {
      sh.getRange(i + 2, 4).setValue(answer);          // Drafted Answer
      sh.getRange(i + 2, 5).setValue(answer);          // Final Answer (editable copy)
      sh.getRange(i + 2, 6).setValue('Expert-reviewed answer (WIM-Assistant queue)');
      drafted++;
      Utilities.sleep(500);
    }
  }
  Logger.log('Drafted ' + drafted + ' answer(s). Review them in the Sheet, ' +
    'set Decision to APPROVE or REJECT, then run processApprovals().');
}

function callClaude_(userText) {
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    GEMINI_MODEL + ':generateContent?key=' + GEMINI_API_KEY;

  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      contents: [{ parts: [{ text: userText }] }],
      generationConfig: {
        maxOutputTokens: 2048,
        temperature: 0.3,
        thinkingConfig: { thinkingBudget: 0 },
      },
    }),
    muteHttpExceptions: true,
  });

  if (res.getResponseCode() !== 200) {
    Logger.log('Gemini draft error ' + res.getResponseCode() + ': ' + res.getContentText());
    return null;
  }
  var parsed = JSON.parse(res.getContentText());
  try {
    return parsed.candidates[0].content.parts[0].text;
  } catch (e) {
    Logger.log('Unexpected Gemini response: ' + res.getContentText());
    return null;
  }
}

// ------------------------------------------------------------
// 5. Process your decisions.
//    APPROVE -> Final Answer joins `documents` (tier web_verified,
//               with embedding if Cohere key set) and the pending
//               review is marked approved.
//    REJECT  -> marked rejected; stays logged, never enters corpus.
// ------------------------------------------------------------
function processApprovals() {
  const sh = getReviewSheet_();
  if (sh.getLastRow() < 2) { Logger.log('Queue is empty.'); return; }
  const data = sh.getRange(2, 1, sh.getLastRow() - 1, 9).getValues();

  let approved = 0, rejected = 0;
  for (let i = 0; i < data.length; i++) {
    const [id, question, category, , finalAnswer, sourceTitle, decisionRaw, status] = data[i];
    if (status !== 'pending') continue;
    const decision = String(decisionRaw).trim().toUpperCase();

    if (decision === 'APPROVE') {
      if (!finalAnswer || finalAnswer === 'OUT_OF_SCOPE') {
        Logger.log('Row ' + (i + 2) + ' skipped: no usable Final Answer.');
        continue;
      }
      const row = {
        content: 'Q: ' + question + '\nA: ' + finalAnswer,
        doc_type: 'reviewed_qa',
        language: 'en',
        source_title: sourceTitle || 'Expert-reviewed answer',
        topic: String(category),
        content_tier: 'web_verified',
        domain_category: category === 'governance' ? 'governance' : 'technical',
      };
      if (typeof COHERE_API_KEY !== 'undefined' && COHERE_API_KEY) {
        const emb = getEmbedding(row.content, 'search_document');
        if (emb) row.embedding = JSON.stringify(emb);
        Utilities.sleep(700);
      }
      const ins = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/documents', {
        method: 'post',
        contentType: 'application/json',
        headers: {
          apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY,
          Prefer: 'return=minimal',
        },
        payload: JSON.stringify(row),
        muteHttpExceptions: true,
      });
      if (ins.getResponseCode() === 201) {
        updatePendingStatus_(id, 'approved');
        sh.getRange(i + 2, 8).setValue('approved');
        approved++;
      } else {
        Logger.log('Row ' + (i + 2) + ' insert failed: ' + ins.getContentText());
      }
    } else if (decision === 'REJECT') {
      updatePendingStatus_(id, 'rejected');
      sh.getRange(i + 2, 8).setValue('rejected');
      rejected++;
    }
  }
  Logger.log('Done. Approved into corpus: ' + approved + ' | Rejected: ' + rejected);
}

function updatePendingStatus_(id, newStatus) {
  UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/pending_reviews?id=eq.' + id, {
    method: 'patch',
    contentType: 'application/json',
    headers: {
      apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY,
      Prefer: 'return=minimal',
    },
    payload: JSON.stringify({
      status: newStatus,
      reviewed_by: 'Dr. Shibu K. Mani',
      reviewed_at: new Date().toISOString(),
    }),
    muteHttpExceptions: true,
  });
}
