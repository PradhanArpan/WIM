# WIM cloud architecture

WIM separates archival files, query-ready data, application code, and runtime
services. That separation lets the dashboard grow without requiring the complete
data collection to occupy the laptop.

```mermaid
flowchart LR
  U["Researcher / data publisher"] --> O["OneDrive Cloud\nraw files + upload inbox"]
  O --> I["GitHub Actions cloud worker\nMicrosoft Graph delta + validators"]
  E["External APIs\ndata.gov.in, GEE, others"] --> I
  I --> Q["Review and deduplication"]
  Q --> S["Supabase Postgres\nquery-ready observations + metadata"]
  Q --> B["Supabase Storage\nGeoJSON, PMTiles, exports"]
  G["GitHub\nsource + reviewed migrations"] --> P["GitHub Pages\nReact dashboard"]
  P --> A["WIM API / Apps Script"]
  A --> S
  P --> B
```

## Storage responsibilities

| Layer | Stores | Does not store |
| --- | --- | --- |
| GitHub | application source, migration scripts, documentation | datasets, service keys |
| OneDrive Cloud | originals, large source files, incoming updates | browser-query tables |
| Supabase Postgres | normalized/query-ready records, provenance, ingestion state | arbitrary raw archives |
| Supabase Storage | optimized map layers and downloadable outputs | secrets |
| Browser | current API responses and rendered map tiles | a synchronized copy of the archive |

Browsers necessarily transfer the small responses needed to render a page and may
keep a temporary HTTP cache. This architecture avoids OneDrive folder sync and
does not download the entire data collection while the dashboard runs.

## Incremental update contract

Every ingestion adapter should calculate a stable source key and content hash.
An unchanged item is skipped. A new observation is inserted. A corrected source
record creates a new revision or an audited update; it must not silently destroy
provenance. Jobs keep a cursor/checkpoint so the next run resumes after a timeout.

For OneDrive Personal, the worker uses delegated `Files.ReadWrite.AppFolder`
authorization because consumer accounts cannot grant application-only access.
The Graph delta link is committed only after the corresponding Supabase metadata
writes succeed, so a failed run replays safely. File bytes exist only in OneDrive
and a bounded temporary cloud-runner file, which is deleted immediately after
hashing or parsing.

## Dashboard composition

The React application should request a compact dashboard manifest first, then
load chart series or map layers on demand. Filters (time, basin, state, district,
parameter, source, quality) should apply consistently to KPI cards, charts,
tables, and the map. Map popups should use the same metric definitions as the
charts rather than a separate data copy.
