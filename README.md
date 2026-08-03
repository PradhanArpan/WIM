# WIM — Water Intelligence Model

This repository is the source of truth for the WIM website, its Google Apps
Script backend, and the versioned description of its Supabase data layer.

Production website: <https://pradhanarpan.github.io/WIM/>

## Repository layout

- `src/`, `public/` — React/Vite web application deployed to GitHub Pages.
- `apps-script/` — recovered and source-controlled Apps Script backend.
- `ingestion/` — cloud-only OneDrive discovery, hashing, and registry worker.
- `supabase/` — schema inventory and the future home of reviewed migrations.
- `docs/` — cloud architecture, migration status, and operating procedures.
- `scripts/` — repeatable migration and validation utilities.

## Local frontend

```powershell
npm install
npm run dev
npm run lint
npm run build
```

The production build uses the `/WIM/` base path required by GitHub Pages.

## Backend configuration

Credentials are not stored in Git. Configure the Apps Script project using
Script Properties as described in [`apps-script/README.md`](apps-script/README.md).
The legacy password-in-URL admin panel is disabled by default and must not be
enabled on a public deployment.

## Data-storage model

- GitHub stores code only.
- OneDrive Cloud is the proposed archive and upload inbox for original files.
- Supabase stores query-ready records, metadata, ingestion state, and optimized
  geospatial assets.
- The browser requests only the filtered records and map layers needed for the
  current view; it does not sync the source-data folders to the laptop.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and
[`docs/MIGRATION_RUNBOOK.md`](docs/MIGRATION_RUNBOOK.md) before changing a live
deployment.

The cloud worker setup and activation gates are documented in
[`docs/CLOUD_INGESTION_SETUP.md`](docs/CLOUD_INGESTION_SETUP.md). Scheduling is
disabled until OneDrive authorization and a non-production Supabase migration
test have both passed.
