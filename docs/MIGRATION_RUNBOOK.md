# Migration runbook

This runbook keeps the current public WIM site operational while its backend and
data are brought under version control.

## Completed in the cloud-foundation branch

1. Cloned the current frontend baseline and preserved its Git history.
2. Recovered all twelve Apps Script modules from the supplied DOCX files.
3. Removed embedded runtime settings from the recovered source.
4. Added an Apps Script manifest, Script Properties configuration, and `clasp`
   synchronization scaffold.
5. Added the Supabase schema inventory without inventing unknown live DDL.
6. Made queued rainfall jobs resumable after time limits and surfaced failed
   Supabase writes.
7. Added a bounded OneDrive Personal cloud worker, a 38-schema registry seed, and
   isolated `wim_` Supabase ingestion-control migration.

## Required before any live cutover

1. Rotate the historical data.gov.in key.
2. Export the live Supabase schema, functions, indexes, RLS policies, and storage
   policies into a private working location; redact secrets.
3. Reconcile the singular and plural observation schemas documented under
   `supabase/schema/expected-contract.md`.
4. Run the Apps Script modules against a non-production Supabase project.
5. Replace the legacy URL-password admin panel with identity-based authorization.
6. Register the least-privilege Microsoft Graph public client and complete the
   one-time device authorization in `CLOUD_INGESTION_SETUP.md`.
7. Test duplicate, revised, partial, timed-out, and malformed input cases.
8. Push a reviewed branch and merge through a pull request.
9. Deploy a new Apps Script version and smoke-test it before changing the website
   endpoint.
10. Deploy the frontend only after the API and map-layer URLs pass production
    smoke tests.

## Rollback

GitHub Pages continues to serve the last successful build if the branch is not
merged. Apps Script deployments are versioned; retain the previous deployment
until the new version is verified. Database migrations must include a tested
down-migration or a documented restore procedure before production execution.
