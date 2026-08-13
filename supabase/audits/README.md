# Supabase schema audits

Run the metadata-only audit after configuring server credentials:

```powershell
python -m wim_ingest audit-schema --output supabase/audits/live-schema.json
```

Generated audit JSON is ignored by Git by default. Review and redact it before
deciding whether a sanitized schema snapshot should be committed.
