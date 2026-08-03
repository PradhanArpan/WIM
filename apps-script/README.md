# WIM Apps Script backend

These `.gs` files were recovered from the twelve supplied DOCX reference files
and converted into deployable source. The DOCX files remain migration evidence;
future edits should be made here and committed to Git.

## Required Script Properties

Open the Apps Script project, then **Project Settings → Script Properties**.
Add only the properties needed by the features you deploy:

| Property | Purpose | Required for |
| --- | --- | --- |
| `SUPABASE_URL` | Supabase project URL | all database calls |
| `SUPABASE_SERVICE_KEY` | server-only service-role key | all database writes |
| `GEMINI_API_KEY` | answer generation | assistant responses |
| `GEMINI_MODEL` | Gemini model identifier | assistant responses |
| `COHERE_API_KEY` | embeddings | optional semantic search |
| `CLAUDE_API_KEY` | legacy diagnostic path | optional/legacy |
| `DATAGOVIN_API_KEY` | data.gov.in access | rainfall/data connectors |
| `INGEST_FOLDER_ID` | Google Drive ingestion inbox | Drive ingestion only |
| `ADMIN_PASS` | legacy admin password | legacy panel only |
| `ENABLE_LEGACY_ADMIN_PANEL` | explicit legacy-panel gate | keep `false` in production |

Run `validateCoreConfiguration()` after setting the core properties. It reports
missing property names but never prints values.

## Source synchronization

1. Install Node.js and the Apps Script CLI (`npm install -g @google/clasp`).
2. Copy `.clasp.json.example` to `.clasp.json`.
3. Insert the existing Apps Script project ID in the local `.clasp.json` only.
4. Run `clasp login`, then `clasp status`.
5. Use `clasp push` only after reviewing `git diff` and validating the Supabase
   schema contract.
6. Create a new Apps Script deployment version; do not overwrite blindly.

`.clasp.json` is ignored because the project identifier is deployment metadata.

## Important deployment gates

- Export the actual Supabase schema before deploying these modules. The recovered
  code references two table conventions; see `supabase/schema/expected-contract.md`.
- Replace the legacy admin panel with identity-based authentication. It is gated
  off by default because its password is transported in the URL.
- Rotate the data.gov.in key that appeared in the historical Word source.
- Confirm the Advanced Drive service is enabled. `appsscript.json` currently pins
  Drive API v2 because `PdfPrep.gs` uses its conversion/OCR parameters.
