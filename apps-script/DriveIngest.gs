// Migrated from the corresponding WIM DOCX reference file.
// Runtime configuration is supplied by Config.gs via Script Properties.

// ============================================================
// WIM-Assistant — Drive Ingestion (DriveIngest.gs)
// Add as a THIRD file in the same Apps Script project.
//
// Instead of pasting text into code, drop documents into a
// Drive folder and run one function. Each file is chunked,
// embedded (if Cohere key set), inserted into Supabase, and
// then renamed with a [DONE] prefix so it's never re-ingested.
//
// SUPPORTED: Google Docs and .txt files.
//   Word (.docx) / PDF: open in Drive > "Open with Google Docs"
//   first — that creates a Google Doc copy this script can read.
//
// SETUP (once):
//   1. Create a Drive folder, e.g. "WIM-Corpus-Inbox".
//   2. Open it; the folder ID is the long code in the URL after
//      /folders/  — paste it below.
//   3. In each file, defaults below are used unless you put a
//      metadata line as the FIRST LINE of the document:
//      meta: language=en; tier=curated; category=technical; topic=water quality
// ============================================================


const INGEST_DEFAULTS = {
  doc_type: 'reference',
  language: 'en',            // en | hi | kn
  content_tier: 'curated',   // curated | web_verified
  domain_category: 'technical', // technical | governance | general
  topic: 'water',
};

// ------------------------------------------------------------
// Run this after dropping files in the folder.
// ------------------------------------------------------------
function ingestFromDrive() {
  const folder = DriveApp.getFolderById(INGEST_FOLDER_ID);
  const files = folder.getFiles();
  let processed = 0, skipped = 0;

  while (files.hasNext()) {
    const file = files.next();
    const name = file.getName();
    if (name.indexOf('[DONE]') === 0) { skipped++; continue; }

    let text = null;
    const mime = file.getMimeType();

    if (mime === MimeType.GOOGLE_DOCS) {
      text = DocumentApp.openById(file.getId()).getBody().getText();
    } else if (mime === MimeType.PLAIN_TEXT) {
      text = file.getBlob().getDataAsString('UTF-8');
    } else {
      Logger.log('SKIPPED (unsupported type ' + mime + '): ' + name +
        ' — convert to Google Doc first ("Open with Google Docs").');
      skipped++;
      continue;
    }

    if (!text || !text.trim()) {
      Logger.log('SKIPPED (empty): ' + name);
      skipped++;
      continue;
    }

    const parsed = parseMetaLine_(text);
    const meta = parsed.meta;
    meta.source_title = name.replace(/\.(txt|gdoc)$/i, '');

    const count = ingestText_(parsed.body, meta);
    Logger.log('Ingested "' + name + '": ' + count + ' chunk(s)');
    file.setName('[DONE] ' + name);
    processed++;
  }
  Logger.log('--- Drive ingestion complete: ' + processed +
    ' file(s) ingested, ' + skipped + ' skipped ---');
}

// ------------------------------------------------------------
// Optional first line of a document:
// meta: language=kn; tier=curated; category=governance; topic=irrigation policy
// ------------------------------------------------------------
function parseMetaLine_(text) {
  const meta = JSON.parse(JSON.stringify(INGEST_DEFAULTS));
  const nl = text.indexOf('\n');
  const firstLine = (nl === -1 ? text : text.substring(0, nl)).trim();

  if (firstLine.toLowerCase().indexOf('meta:') === 0) {
    firstLine.substring(5).split(';').forEach(function (pair) {
      const kv = pair.split('=');
      if (kv.length !== 2) return;
      const k = kv[0].trim().toLowerCase();
      const v = kv[1].trim();
      if (k === 'language') meta.language = v;
      if (k === 'tier') meta.content_tier = v;
      if (k === 'category') meta.domain_category = v;
      if (k === 'topic') meta.topic = v;
      if (k === 'doc_type') meta.doc_type = v;
    });
    return { meta: meta, body: nl === -1 ? '' : text.substring(nl + 1) };
  }
  return { meta: meta, body: text };
}

// Shared insert logic (uses chunkText/getEmbedding from Code.gs)
function ingestText_(text, meta) {
  const chunks = chunkText(text, 3200, 400);
  let inserted = 0;

  for (let i = 0; i < chunks.length; i++) {
    const row = {
      content: chunks[i],
      doc_type: meta.doc_type,
      language: meta.language,
      source_title: meta.source_title,
      page: i + 1,
      topic: meta.topic,
      content_tier: meta.content_tier,
      domain_category: meta.domain_category,
    };
    if (typeof COHERE_API_KEY !== 'undefined' && COHERE_API_KEY) {
      const emb = getEmbedding(chunks[i], 'search_document');
      if (emb) row.embedding = JSON.stringify(emb);
      Utilities.sleep(700);
    }
    const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/documents', {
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
    else Logger.log('  chunk ' + (i + 1) + ' failed: ' + res.getContentText());
  }
  return inserted;
}
