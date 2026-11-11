# Mahamm operations runbook · P0-08

Owner: Mohamed Al Hawaj. This is the deployment/recovery procedure and evidence ledger. **P0-08 is in progress:** provisioned service identifiers and implemented tools do not establish a healthy deployment, scheduled backups, a successful restore, or production Microsoft sign-in.

## Current inventory and acceptance

Railway workspace: **Markos AI's Projects**. Project: [mahamm](https://railway.com/project/b5f55c1b-70d3-42b0-87f8-e1da4fda8c36), ID `b5f55c1b-70d3-42b0-87f8-e1da4fda8c36`. Environment: `production`, ID `c191d502-7bd2-4fa6-ae1d-a4b0f23992de`.

| Resource      | Provisioned identifier / intended address        | Readiness evidence                                               |
| ------------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| Postgres      | `c185d8ce-c0d8-45e7-833a-49e80732160b`           | Deployment, private connectivity and applied migrations: pending |
| Web           | `bc9c493f-6785-45ef-8462-40d964451a95`           | Healthy application deployment: pending                          |
| Jobs          | `2f482cfc-bf6f-4f48-a997-fd508b23a83d`           | Live five-minute cadence: pending                                |
| Backups       | `6a273895-fb48-434d-b813-e28bd72dadd7`           | Live nightly upload and retention verification: pending          |
| Public origin | `https://web-production-ba935f0e.up.railway.app` | HTTPS health, sign-in and session verification: pending          |

The user explicitly chose **Hobby**, approving encrypted nightly backups with verified restores as the replacement for mandatory daily/weekly Railway volume backups. The volume-backup API rejected the current plan; **volume backups are not enabled and no Pro upgrade is authorized**. This approved exception is recorded in the decisions log. The replacement must still be demonstrated before the milestone is complete.

- [ ] Production web deployment is healthy and uses the intended committed revision.
- [ ] Real company Microsoft sign-in succeeds at the production origin; fixture login is absent.
- [ ] At least two consecutive scheduled heartbeat buckets are independently verified.
- [ ] A live encrypted nightly backup is uploaded, verified and retained under the configured 30-day policy.
- [ ] A downloaded backup is restored into an empty isolated database; manifest comparisons and spot checks pass.
- [ ] This ledger records the deployment, heartbeat, backup and restore evidence without credentials or private task content.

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

The process inserts one successful `JobRun` per five-minute UTC bucket and exits. Its safe JSON result contains `job`, `runKey` and `recorded`. A retry in the same bucket returns `recorded:false` and leaves the original timestamps unchanged. P0-08 runs the heartbeat only; notification, rollover and other rule jobs remain their later milestones. No scheduler HTTP endpoint exists; a reserved `JOBS_SECRET` does not authorize any route.

For a controlled **local/test** simulation, select the isolated test database privately, then run:

```bash
pnpm jobs:tick --now=2026-10-28T10:00:00+03:00
```

An explicit offset is required. Simulated or manually inserted rows are not evidence that Railway's live schedule works. To inspect actual cadence, use a read-only database session and record metadata only:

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

Set `AUTH_URL` to the matching HTTPS origin. The production callback and a fresh real-account sign-in remain **pending**; the earlier local Microsoft login does not satisfy this gate. Record the date, deployed revision, company-member/session success and current app role. Do not retain authentication codes, raw tokens, cookies or session payloads as evidence.

## Encrypted backups and recovery

Detailed implementation and command options are maintained in [backup tools](backup-tools.md). The dedicated runner image is [infra/backup.Dockerfile](../infra/backup.Dockerfile). Its intended nightly schedule is `0 23 * * *` UTC (02:00 Bahrain); live schedule evidence remains pending. The current contracts are:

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

## Rollback and secret rotation

**Application rollback:** select the last known-good compatible Railway deployment/revision. Migrations must remain additive and backward-compatible; rolling back code does not undo schema changes. Keep the database intact, diagnose failed migrations before retrying, and never edit already-applied migration files or rewrite historical `Activity`. A data recovery uses the verified restore procedure, not an automatic down migration.

**Microsoft client secret:** create an overlapping replacement in Entra, update the private web variable and redeploy, then prove a fresh company sign-in before revoking the previous secret. Confirm and record the production credential expiry; the previously verified local credential expires **9 May 2027**. Changing the client secret does not require changing `AUTH_SECRET`.

**Session secret:** the current application accepts a single `AUTH_SECRET`. Rotation invalidates existing session cookies and requires staff to sign in again; seamless overlapping-key rotation is not implemented. Plan that interruption, replace the private value and redeploy, then verify fresh sign-in. Rotate immediately when compromise requires it.

**Database/storage credentials:** coordinate changes across web, migration, jobs and backup connection references; validate each consumer before revoking the previous credential. Do not place secrets in command arguments, source, screenshots or the ledger.

**Backup encryption key:** the current runner accepts one key, not a historical keyring. Retain prior keys securely for every retained object that needs them; changing the current value does not re-encrypt older backups. Verify restoration with the matching old/new keys before discarding a key or changing retention.

## Evidence ledger · pending live verification

| Check           | Required nonsecret evidence                                                                            | Current result                                       |
| --------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Release         | Commit SHA; web/jobs/backup deployment IDs; UTC time                                                   | Pending                                              |
| Database        | PostgreSQL version; migration success; private connectivity                                            | Pending                                              |
| Web             | HTTPS health status/body; fixture-provider absence                                                     | Pending                                              |
| Entra           | Production callback saved; fresh real company session; current app role                                | Pending user configuration/login after web readiness |
| Heartbeat       | Scheduled-run timestamps and consecutive five-minute keys; successful exits                            | Pending                                              |
| Backup          | Nightly UTC schedule; encrypted object key/size; upload verification; 30-day policy check              | Pending                                              |
| Restore         | Downloaded object; empty scratch target; schema/count comparisons; read-only spot checks; elapsed time | Pending                                              |
| Backup decision | User-approved Hobby encrypted-nightly/verified-restore replacement; no volume backups                  | Approved; replacement runtime evidence pending       |
| Next drill      | Last completed drill plus three months; responsible operator                                           | Set after first successful drill                     |

Update results only after the corresponding check succeeds. Leave failed or unverified gates visible and record corrective action without publishing secrets.
