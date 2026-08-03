# WIM cloud ingestion worker

This Python package runs in GitHub Actions. It is not part of the public website
bundle and it does not rely on the laptop at runtime.

Current responsibilities:

- exchange a OneDrive Personal refresh token for a short-lived Graph token;
- discover the app-folder hierarchy through Microsoft Graph delta queries;
- upsert stable item IDs and metadata to Supabase;
- commit the delta link only after successful metadata writes;
- download a bounded number of pending files to the cloud runner for SHA-256;
- remove every temporary file immediately;
- seed the 38 profiled schema-family definitions;
- export a metadata-only Supabase schema audit without reading table rows.

The first release intentionally stops at inventory, deduplication identity, and
schema registration. Dataset-specific parsing and publication should be added one
vertical slice at a time, beginning with the planning package's recommended small
river/rainfall subset.

## Development

```powershell
python -m pip install -e ingestion
python -m compileall -q ingestion/src ingestion/tests
python -m unittest discover -s ingestion/tests -t ingestion -v
```

No command prints access tokens, refresh tokens, or Supabase keys.
