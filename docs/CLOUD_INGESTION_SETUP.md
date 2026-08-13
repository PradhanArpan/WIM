# Cloud-only OneDrive ingestion setup

The WIM archive stays in OneDrive. GitHub Actions performs bounded server-side
discovery and hashing, and Supabase stores metadata and later query-ready records.
The browser never receives OneDrive credentials and the laptop is not part of the
runtime path.

## Why delegated authorization is required

The archive is in OneDrive Personal. Microsoft personal accounts cannot authorize
application-only access. WIM therefore uses delegated authorization with the
least-privilege `Files.ReadWrite.AppFolder` scope and `offline_access`. The refresh
token is stored as a GitHub Actions secret and is never committed or printed.

## One-time Microsoft application registration

1. Open Microsoft Entra admin center and create an app registration named
   `WIM Cloud Ingestion`.
2. Choose **Personal Microsoft accounts only** (or organizational + personal if
   the portal does not offer personal-only for the account).
3. Under **Authentication**, enable **Allow public client flows**.
4. Under **API permissions**, add Microsoft Graph delegated permission
   `Files.ReadWrite.AppFolder`. Do not add a broad whole-drive permission.
5. Copy the Application (client) ID. It is an identifier, not a secret.

## Authorize without exposing the token

From the repository root:

```powershell
python -m pip install requests
python scripts/bootstrap_onedrive_oauth.py --client-id YOUR_CLIENT_ID
```

The script displays Microsoft's device-login instruction, creates/verifies the
OneDrive app folder, stores `MS_CLIENT_ID` as a GitHub variable, and sends the
refresh token directly to GitHub Secrets over standard input. It never writes the
token to disk.

Move `National Water Data Portal` into the new OneDrive
`Apps/WIM Cloud Ingestion` folder using OneDrive on the web. A cloud-side move
does not download the archive.

## Supabase preparation

1. Link the correct Supabase project and first run `supabase db pull` to capture
   its existing schema and migration history.
2. Review the pull against `supabase/schema/expected-contract.md`.
3. Test `20260803_001_cloud_ingestion_control.sql` on a non-production branch or
   project.
4. Apply the migration through `supabase db push`, not by editing production
   tables manually.
5. Add repository secrets `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`.

The migration creates isolated `wim_` control tables, enables RLS, grants no
browser role, and allows the service role only. It does not alter recovered WIM
tables.

## Safe activation sequence

Run the **OneDrive cloud ingestion** workflow manually in this order:

1. `discover-dry-run` — confirms Microsoft authorization and counts metadata.
2. `discover-apply` — records items and commits the delta link last.
3. `seed-registry` — loads the 38 planning schema families.
4. `hash-pending` with 5 files — downloads only to the cloud runner, hashes, and
   deletes each temporary file immediately.
5. Repeat hashing in bounded batches after reconciling counts and duplicates.

Scheduling remains deliberately disabled until the first four checks succeed.
Only then add a daily schedule.

## Token renewal

Microsoft personal-account refresh tokens can expire or be revoked. If the
workflow reports `invalid_grant`, rerun the bootstrap command. The script replaces
the GitHub secret without exposing the token.
