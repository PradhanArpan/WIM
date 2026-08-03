# Recovered Supabase contract

This inventory is derived from the recovered Apps Script callers. It documents
what the code expects; it does **not** prove that the live database has this exact
schema.

## Flat/dashboard convention

- `observations`
- `ingest_jobs`
- `ingest_districts`
- `ingest_status` (view or table)
- `kmea_districts`
- `documents`
- `pending_reviews`
- RPC functions `hybrid_search` and `keyword_search`

The rainfall upsert expects a unique conflict target on:

`quantity, location_id, period_start, granularity, source`

## Normalized ingestion convention

- `source`
- `parameter`
- `station`
- `observation`
- `coverage`
- `ingest_run`

These singular tables are used by `Ingest.gs` and `Supabase.gs`, while the newer
orchestrator and dashboard use the plural flat convention. Deploying both without
a documented compatibility layer is unsafe. The live export must determine which
is canonical and whether the other is obsolete, a view, or a staged migration.

## Verification queries to prepare

After the schema export, add read-only checks for required columns, conflict
constraints, RPC signatures, RLS policies, and one fixture ingest. Do not run the
recovered write paths against production until these checks pass in staging.
