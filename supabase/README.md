# Supabase source control

This directory is intentionally a scaffold until the actual live schema is
exported. The provided Apps Script files are API clients; they are not an
authoritative database definition.

Do not create production tables from assumptions. Export and review the live
schema first, then place ordered SQL migrations in `migrations/`. Each migration
must include purpose, compatibility notes, and a rollback/restore plan.

Recommended export inventory:

- tables, views, columns, constraints, indexes, sequences
- RPC functions (`hybrid_search`, `keyword_search`, and any data tools)
- RLS enablement and policies
- storage buckets and policies
- extensions, including vector/PostGIS if used
- scheduled functions or database webhooks

Service-role keys belong only in server-side secret stores. The browser must use
an anonymous key with RLS or, preferably, a narrow server API.
