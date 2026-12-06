# Mahamm operations runbook · P0-08

Owner: Mohamed Al Hawaj. P0-08 production operations are implemented and verified below: hosted company sign-in, scheduled heartbeat, encrypted backup and a real scratch restore. This runbook records the procedures and evidence; the final default-branch release is also recorded in [PR11](https://github.com/alhawajm/mahamm/pull/11).

## Current inventory and acceptance

Railway workspace: **Markos AI's Projects**. Project: [mahamm](https://railway.com/project/b5f55c1b-70d3-42b0-87f8-e1da4fda8c36), ID `b5f55c1b-70d3-42b0-87f8-e1da4fda8c36`. Environment: `production`, ID `c191d502-7bd2-4fa6-ae1d-a4b0f23992de`.

| Resource      | Provisioned identifier / intended address        | Readiness evidence                                                     |
| ------------- | ------------------------------------------------ | ---------------------------------------------------------------------- |
| Postgres      | `c185d8ce-c0d8-45e7-833a-49e80732160b`           | PostgreSQL 16, private connectivity and migration application verified |
| Web           | `bc9c493f-6785-45ef-8462-40d964451a95`           | Healthy application deployment and real sign-in verified               |
| Jobs          | `2f482cfc-bf6f-4f48-a997-fd508b23a83d`           | Two successive automatic five-minute buckets verified                  |
| Backups       | `6a273895-fb48-434d-b813-e28bd72dadd7`           | Nightly backup and repeat scratch restore verified                     |
| Public origin | `https://web-production-ba935f0e.up.railway.app` | HTTPS readiness and user-confirmed Microsoft sign-in verified          |

Raedat uses Railway **Hobby** with encrypted nightly backups and verified scratch restores. See the decisions log for the approved backup plan and the recovery ledger below for the latest checks.

- [x] Production web deployment is healthy and uses the intended committed application revision.
- [x] Real company Microsoft sign-in succeeds at the production origin; fixture login is absent.
- [x] At least two consecutive scheduled heartbeat buckets are independently verified.
- [x] A live encrypted backup is uploaded and verified; nightly scheduling and the tested 30-day policy are configured.
- [x] A downloaded backup is restored into an empty isolated database; manifest comparisons pass.
- [x] This ledger records the deployment, heartbeat, backup and restore evidence without credentials or private task content.
- [x] Native GitHub pushes wait for CI and deploy the tested revision; all three validation releases succeeded.

## Build and deploy

Use the pinned project toolchain: Node 24, pnpm `10.34.9`, committed lockfile, generated Prisma client. The current runtime keeps the full installed toolchain because production migration execution requires Prisma and `jobs:tick` requires the existing `tsx`. Backup/restore runners also require PostgreSQL **16** `pg_dump` and `pg_restore` clients. Follow the checked-in Docker configuration; do not prune these executables from the runtime without replacing and testing their execution paths.

Infrastructure is authored in [`.railway/railway.ts`](../.railway/railway.ts), using the pinned `railway@3.16.0` development SDK. Review the current plan against the inventory before applying it; keep existing credentials represented by `preserve()`. The tooling is described in [`.railway/README.md`](../.railway/README.md). Legacy `railway.toml` is not the configuration path for these new services; the reviewed Railway transition has a 1 December 2026 cutoff. Never export decrypted variables into source or commit an authenticated CLI link file.

For a new release:

1. Run the repository quality gates and review the committed revision. Build with `pnpm install --frozen-lockfile` and `pnpm build`; neither step needs live credentials.
2. Supply private runtime variables through Railway. Web needs `DATABASE_URL`, migration connectivity through `DIRECT_URL` where configured, `AUTH_URL`, `AUTH_SECRET`, the company Entra settings and approved admin bootstrap lists. Set `AUTH_TEST_MODE=0`. Jobs need database connectivity. Backups use their explicit backup/storage/key variables; see below. Do not seed production.
3. Apply committed migrations in the web pre-deploy phase:

   ```bash
   pnpm db:migrate:deploy
   ```

4. Start the web process using the Docker start command (`pnpm start --hostname 0.0.0.0`) and Railway's supplied port. Set the health-check path to `/api/health`.
5. Configure the short-lived jobs process as `pnpm jobs:tick`, schedule `*/5 * * * *` in UTC, with restart policy `NEVER`. Configure the backup process separately for a nightly UTC schedule and normal exit. Actual configured backup time and deployment IDs belong in the ledger below.
6. Check health, a real company sign-in and fresh session, then the scheduled heartbeat and backup evidence. A successful build is not proof of these runtime checks.

Two justified P0-08 dependencies are added: runtime `@aws-sdk/client-s3@3.1166.0` supplies S3-compatible requests and SigV4 signing; development `railway@3.16.0` supplies the supported infrastructure definitions. The existing `tsx` remains the jobs executor.

## Health and scheduler checks

```bash
curl --fail --silent --show-error https://web-production-ba935f0e.up.railway.app/api/health
```

Expected: HTTP 200 with `{"status":"ok"}`. Missing configuration or a failed database probe returns HTTP 503 with `{"status":"unavailable"}`. Responses are uncached and disclose no connection strings, account data or stack traces. Health proves database connectivity only; it does not verify sign-in, migrations, backup recoverability or cron cadence.

Inside the jobs runtime, with its private environment already configured:

```bash
pnpm jobs:tick
```

The process inserts one successful heartbeat `JobRun` per five-minute UTC bucket and exits. Its JSON result contains `job`, `runKey`, `recorded` and aggregate outcomes for the scheduled work. A retry in the same bucket returns `recorded:false` and leaves the original heartbeat timestamps intact. Digest failures are recorded and can retry. Prior-day failures appear once per active admin, using the Bahrain calendar day.

Weekly Summary uses `summary:{weekStart}`. A successful publication creates the report and its in-app notices together. Check **Settings › Admin › System** for the scheduled run and **Team Overview › Weekly summary** for the report. The job needs no Outlook sender.

For a controlled **local/test** simulation, select the isolated test database privately, then run:

```bash
pnpm jobs:tick --now=2026-10-28T10:00:00+03:00
```

An explicit offset and a PostgreSQL database name ending in `_test` are required. The clock runs the same database-backed schedule. The simulation uses in-app notifications and disables external delivery. To inspect actual Railway cadence, use a read-only database session and record metadata only:

```sql
SELECT "job", "runKey", "startedAt", "finishedAt", "ok"
FROM "JobRun"
WHERE "job" = 'heartbeat'
ORDER BY "startedAt" DESC
LIMIT 6;
```

If a tick fails, inspect the sanitized CLI result, service exit status, selected environment, private database connectivity and migration state. Do not log raw Prisma errors or query private task content to diagnose a heartbeat.

## Production Microsoft sign-in

The existing company registration uses the concrete tenant issuer, member claim `acct=0`, and immutable object-ID identity mapping. Preserve these checks, the ID-token optional claim and delegated `openid profile email User.Read` declarations. The initial admin requires both configured email and immutable object-ID allowlists on first creation; existing roles and preferences remain application-controlled.

After the deployed web application is healthy, add the reviewed production Web callback to that registration while preserving the working localhost callback:

```text
https://web-production-ba935f0e.up.railway.app/api/auth/callback/microsoft-entra-id
```

Set `AUTH_URL` to the matching HTTPS origin. Both production callback configuration and a real company sign-in were confirmed by the user on 11 November 2026. The restored snapshot independently contains one active, onboarded ADMIN. Keep future sign-in checks separate from fixtures; never retain codes, raw tokens, cookies or session payloads as evidence.

## Personal invitations

Enable `AUTH_PERSONAL_INVITES=1` on the web service with its canonical HTTPS `AUTH_URL` after applying the personal accounts migration. Verify the Microsoft provider and the personal passkey provider, a signed-out options request from the same origin, and rejection of a forged or expired challenge. Invite links are shared by verified work-account holders. Account enrollment and returning sign-in are exercised against the isolated Playwright fixture database. Passkeys bind to the canonical hostname, so plan re-enrollment before moving the app to a new domain.

## In-app daily digest

The five-minute job respects Bahrain working days, holidays, and each person's digest preferences. A qualifying recipient gets one **Daily digest** entry in the notification tray when there is work to review. It opens the live digest on My Day. An empty check records its outcome without creating a notification. Review the aggregate scheduler outcomes and `digest:in-app:{userId}:{date}` records when diagnosing reminders. Pending phone deliveries use explicit queue markers and respect those working days and personal quiet hours. Actual phone delivery is wired in P2-05.

The optional admin email test has its own Exchange sender configuration. If email is enabled separately, use a dedicated single-tenant app with an Exchange role scoped to the approved shared mailbox. Verify the allowed sender and an unrelated mailbox with `Test-ServicePrincipalAuthorization` before adding `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, and `MAIL_SENDER` to the web service. The daily digest works without those variables. [Microsoft Exchange application RBAC](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac)

Scheduler failure summaries independently use those optional sender variables on the jobs service. Each summary contains the date and aggregate counts. When the sender is unavailable, the admin sees the summary in Mahamm. A pending or ambiguous send keeps that entry visible and prevents a duplicate email attempt.

## Encrypted backups and recovery

Detailed implementation and command options are maintained in [backup tools](backup-tools.md). The dedicated runner image is [infra/backup.Dockerfile](../infra/backup.Dockerfile). Its nightly schedule is `0 23 * * *` UTC (02:00 Bahrain). Recent overnight executions and a repeat scratch restore are recorded below. The current contracts are:

- `BACKUP_DATABASE_URL` explicitly identifies the source; there is no application-URL fallback.
- `BACKUP_ENCRYPTION_KEY` is a canonical base64-encoded 32-byte key, supplied privately and kept recoverable separately from the bucket.
- `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` and `STORAGE_BACKUP_BUCKET` configure the private S3-compatible store.
- AES-256-GCM authenticates the dump and manifest. The manifest records all public-table row counts and a schema SHA-256 from the same database snapshot.
- Managed objects use `mahamm/postgres/v1/`. The tool prunes objects older than 30 days only after a verified upload, within that managed namespace. This does not establish an independently tested provider lifecycle rule.

Inside the backup runner, with secrets already supplied:

```bash
node tools/backup-cli.mjs
```

For the first live run, record the object key, creation time, encrypted size, upload/head metadata verification outcome and sanitized exit status. Confirm the nightly schedule actually executes. Head metadata alone does not authenticate downloaded ciphertext; the restore verifies GCM and the archive hash. A tool unit test, local archive or uploaded object alone is not a completed restore drill.

Perform the first drill before closing P0-08 and repeat **quarterly**, and after material changes to database versions, encryption, credentials or backup tooling:

1. Prepare a new, empty local PostgreSQL 16 scratch database named `mahamm_restore_<unique_suffix>` on an explicit loopback port other than `5432` or `5433`. Set `RESTORE_DATABASE_URL` privately. The tool refuses remote/default/application targets and existing tables; it never drops or cleans them.
2. Provide the storage credentials and the encryption key matching the selected object. Download and restore the selected managed key through the CLI:

   ```bash
   node tools/restore-backup-cli.mjs <managed-object-key>
   ```

3. Require successful archive authentication, exact schema fingerprint and all public-table count comparisons. Perform read-only spot checks of expected relationships and migration state without printing private titles/descriptions or identity values.
4. Record the object, scratch identifier, PostgreSQL version, timestamp, comparison results, operator and elapsed recovery time in the ledger. Preserve only nonsecret evidence; keep dumps and any private diagnostic artifacts out of Git.

For a real recovery, pause jobs/backups and stop application writes, preserve the damaged source, and validate the backup in scratch first. Promotion to a replacement production database is a separate, reviewed operator cutover; the restore tool deliberately cannot overwrite the current production database. Update service connection references, apply only appropriate committed migrations, then recheck health, company sign-in, heartbeat and the next backup before retiring the previous source.

## Task attachment storage

The `web` and `jobs` services use the private `mahamm-attachments-storage` bucket. Set `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`, and `STORAGE_ATTACHMENT_BUCKET` from that bucket’s service references. The backup service uses its own bucket and credentials. The Hobby plan meters the data stored, so attachment usage can increase the bill. [Railway bucket billing](https://docs.railway.com/storage-buckets/billing)

Mahamm serves uploads, downloads and previews through its own origin. Use the five-minute `attachmentCleanup` result to check removal from object storage. A failed cleanup keeps its queue record for a later retry. The latest release can apply the additive migration before the previous build stops serving requests.

## Rollback and secret rotation

**Application rollback:** select the last known-good compatible Railway deployment/revision. Migrations must remain additive and backward-compatible; rolling back code does not undo schema changes. Keep the database intact, diagnose failed migrations before retrying, and never edit already-applied migration files or rewrite historical `Activity`. A data recovery uses the verified restore procedure, not an automatic down migration.

**Microsoft client secret:** create an overlapping replacement in Entra, update the private web variable and redeploy, then prove a fresh company sign-in before revoking the previous secret. Confirm and record the production credential expiry; the previously verified local credential expires **9 May 2027**. Changing the client secret does not require changing `AUTH_SECRET`.

**Session secret:** the current application accepts a single `AUTH_SECRET`. Rotation invalidates existing session cookies and requires staff to sign in again; seamless overlapping-key rotation is not implemented. Plan that interruption, replace the private value and redeploy, then verify fresh sign-in. Rotate immediately when compromise requires it.

**Database/storage credentials:** coordinate changes across web, migration, jobs and backup connection references; validate each consumer before revoking the previous credential. Do not place secrets in command arguments, source, screenshots or the ledger.

**Backup encryption key:** the current runner accepts one key, not a historical keyring. Retain prior keys securely for every retained object that needs them; changing the current value does not re-encrypt older backups. Verify restoration with the matching old/new keys before discarding a key or changing retention.

## Evidence ledger · 11 November 2026

| Check           | Required nonsecret evidence                                                               | Current result                                                                                                                                                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release         | Commit SHA; web/jobs/backup deployment IDs; UTC time                                      | Application revision `a16b66f7417dd0676c8c89edc6561b20bd94b800`; web `188cfc7f-8202-4a2e-8d37-01e8860d9af2`; jobs `5dac091d-8422-4b06-a31d-728ff52d9865`; backups `98871447-ecf3-4515-9803-dfdfaecc6053`; all successful on 11 Nov 2026 |
| Database        | PostgreSQL version; migration success; private connectivity                               | PostgreSQL 16, one committed migration; private connectivity verified by readiness and live backup                                                                                                                                      |
| Web             | HTTPS health status/body; fixture-provider absence                                        | HTTP200 `{"status":"ok"}`; Microsoft-only entry, CSP and HSTS verified                                                                                                                                                                  |
| Entra           | Production callback saved; fresh real company session                                     | Both callbacks confirmed in the user's screenshot; real production sign-in confirmed by user                                                                                                                                            |
| Heartbeat       | Scheduled-run timestamps and consecutive five-minute keys; successful exits               | Automatic runs 08:15:40–08:15:42UTC and 08:20:39–08:20:42UTC exit normally; structured logs confirm 08:15/08:20UTC keys with recorded:true. Initial08:10 deployment run is separate evidence.                                           |
| Backup          | Nightly UTC schedule; encrypted object key/size; upload verification; 30-day policy check | `0 23 * * *` (02:00 Bahrain); 08:11UTC off-schedule verification uploaded48,219 encrypted bytes; readback/hash passed; zero expired objects. Next overnight trigger is not yet observed.                                                |
| Restore         | Downloaded object; empty scratch target; schema/count comparisons; elapsed time           | 08:12:26–08:12:31UTC,4.8s; fresh loopback scratch; all 22 public tables/schema matched (User1,JobRun1,migration1). Production untouched.                                                                                                |
| Backup decision | User-approved Hobby encrypted-nightly/verified-restore replacement; no volume backups     | Approved and live recovery verified; no Pro upgrade or native-volume schedule                                                                                                                                                           |
| Next drill      | Last completed drill plus three months; responsible operator                              | 11 February 2027; Mohamed Al Hawaj                                                                                                                                                                                                      |

The restored object is `mahamm/postgres/v1/2026-11-11T08-11-05-670Z_687c5f8d-9f96-4889-b9dd-a3833558e36e.enc`; matched schema fingerprint: `00cc5e3bd12903132b1774745123db0477f9056a81ae14d32998eec174b52f90`. The restore used the independently retained local recovery key, not a newly fetched encryption key. A read-only aggregate check also confirmed the single restored user is active, ADMIN and onboarded. No private row contents appear in this ledger. The complete manifest comparison and synthetic Arabic-content round-trip are separate checks; actual production has no tasks yet.

Native GitHub source connections succeed using an explicit branch, even though the separate visibility lookup and project-token creation requests were denied. All three services have Wait for CI enabled. No Actions deployment token or extra plugin connection is needed. The validation branch is connected only for the first push-to-deploy proof; switch all sources to main after merge. Web and heartbeat deployments each run additive migrations because native builds can complete independently; never rely on completion order for a large schema change.

Native validation release: commit `5aef14287ef39d1b5252edfaf03b5b9b9d88d9c6` queued all three services while CI ran. CI42987888147 passed on11Nov2026 at08:44:53UTC. Backups `f6b4b7ac-d5f6-4bd7-b194-5f5fbe53bc91` succeeded at08:45:48UTC; web `7c72352c-e9ad-4685-9f87-7467f957d1d5` at08:46:30UTC; jobs `cc4a80f6-4ae1-42d5-9e45-277114e083e6` at08:47:45UTC. Each record names the exact repository/branch/commit, rather than a CLI upload. Final main-source readback and release identifiers are in the PR handoff.

Prisma migrations use an advisory lock. If independently deployed services contend through a long migration, one new pre-deploy can fail after the lock deadline; retry that deployment after the migration finishes. Keep the prior compatible image and never disable the migration lock or rewrite applied migrations.

Update results only after the corresponding check succeeds. Leave failed or unverified gates visible and record corrective action without publishing secrets.

## Repeat restore drill · 6 December 2026

Maintainer **Mohamed Al Hawaj**. The recovery rehearsal used the latest successful nightly object, `mahamm/postgres/v1/2026-12-05T23-02-13-741Z_67b882ed-0b89-4b90-9ab7-17f6c7895447.enc`. The scheduled backup completed at 23:02:16 UTC on 5 December (02:02 Bahrain on 6 December) under deployment `416292f8-45c2-4717-a1cf-0146388dc9f8`. A read-only bucket check confirmed the uploaded size of 261,218 encrypted bytes and the ciphertext hash metadata. The 3 and 4 December nightly executions also succeeded.

| Check                             | Result                                                                                                                                                                                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scratch isolation                 | PostgreSQL 16.15, new empty database `mahamm_restore_p308_15f8082eb426`, loopback on port 5549, temporary memory-backed storage and zero published ports. The scratch container was removed after verification.                                                                                                     |
| Recovery credentials and archive  | The independently retained recovery key authenticated the downloaded archive. The restore CLI validated the archive format, length and SHA-256 before restoring in one transaction.                                                                                                                                 |
| Exact snapshot comparison         | All 33 public-table row counts and schema SHA-256 `0cf69b9b0c745d69ffbba7b42a035fa23678a24a227d3a85dacc55fa4a56b7c0` matched the encrypted manifest. The source held 11 applied migrations through `20261203010000_event_templates`. Aggregate checks passed for task owner references and accepted task due dates. |
| Profile-photo migration rehearsal | After the exact comparison, applied `20261203020000_microsoft_profile_photos` SQL directly in a separate scratch transaction. All 33 original table counts stayed the same. The new cache started empty and its cascading user foreign key was validated.                                                           |
| Duration                          | Restore CLI 3.268 seconds. The full 27.892 seconds included provider checks, setup, comparison, migration rehearsal and cleanup. The drill ran 07:53:17–07:53:45 UTC on 6 December.                                                                                                                                 |
| Next drill                        | By 6 March 2027, or sooner after a material change. Mohamed Al Hawaj owns the repeat check.                                                                                                                                                                                                                         |

The drill used read-only access to production storage and made all database changes on scratch.
