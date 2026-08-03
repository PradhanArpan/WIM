# OneDrive Cloud integration plan

OneDrive can be the online source-file archive, but the public browser should not
read a personal OneDrive folder directly. Direct access introduces expiring share
links, CORS limitations, rate limits, and either public exposure or user login.

The recommended connector is server-side Microsoft Graph:

1. Create a dedicated OneDrive folder such as `WIM-Data-Inbox` and keep it
   online-only on Windows.
2. Register an application in Microsoft Entra ID with the narrowest file access
   that works for the account and tenancy.
3. Store the Graph client credentials in the ingestion service's secret store,
   never in GitHub or frontend JavaScript.
4. Enumerate folder changes with Microsoft Graph delta queries so unchanged files
   are not downloaded or processed again.
5. Stream each new or changed item to a validator, calculate a content hash, and
   record the OneDrive item ID, eTag, hash, modified time, and ingestion result.
6. Transform validated tables into Supabase records; convert heavy geometry to an
   optimized web format and place it in object storage.
7. Move or tag completed source items and retain an auditable error queue.

This connector requires an Entra application choice and credentials, so it is a
separate deployment step rather than something that should be guessed into the
repository.
