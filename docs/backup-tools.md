# Encrypted database backup tools

The Hobby deployment uses one nightly encrypted logical backup as its production recovery path. Railway native volume backups require Pro and are not enabled. The backup service uses `infra/backup.Dockerfile` (Node 24 and PostgreSQL 16 clients); the web image does not need PostgreSQL tools.

## Configuration

Set these as private backup-service variables. The tools do not load `.env` files and never fall back to application database variables.

| Variable                    | Meaning                                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `BACKUP_DATABASE_URL`       | Explicit PostgreSQL 16 source URL; use Railway private networking in production.                            |
| `BACKUP_ENCRYPTION_KEY`     | Canonical base64 encoding of exactly 32 cryptographically random bytes.                                     |
| `STORAGE_ENDPOINT`          | HTTPS S3-compatible endpoint, without credentials/query parameters. Railway uses virtual-hosted addressing. |
| `STORAGE_REGION`            | Provider region.                                                                                            |
| `STORAGE_ACCESS_KEY_ID`     | Private bucket access key.                                                                                  |
| `STORAGE_SECRET_ACCESS_KEY` | Private bucket secret key.                                                                                  |
| `STORAGE_BACKUP_BUCKET`     | Dedicated private backup bucket name.                                                                       |
| `RESTORE_DATABASE_URL`      | Restore only: explicit loopback scratch URL, described below.                                               |

Keep a separately secured offline recovery copy of the encryption key, together with its activation date. Bucket access alone cannot recover archives without this key. Keep earlier keys while any retained archive uses them. Do not paste keys, connection URLs or archive contents into logs, tickets, source control or shell command arguments. Provider credentials and the encryption key belong in the deployment's secret manager.

## Backup

```sh
node tools/backup-cli.mjs
```

The service exits after one run. Its schedule is `0 23 * * *` UTC, which is 02:00 Bahrain. Successful output is one JSON object containing only the object key, encrypted byte count, pruned count, public-table row counts and schema fingerprint. Failure is a nonzero exit and a sanitized stage code. PostgreSQL diagnostics are suppressed because they can contain private SQL or row values.

The source transaction is repeatable-read/read-only. Its exported snapshot is shared with `pg_dump --format=custom --compress=gzip:6`; all public-table counts and a schema fingerprint are captured under that same snapshot. The manifest records the archive's byte length and SHA-256, creation instant and PostgreSQL major version. It is encrypted together with the dump using AES-256-GCM, a fresh 96-bit nonce and an authenticated version header. Temporary plaintext lives in a private OS temporary directory and is removed before upload; all temporary files are removed on ordinary success/failure. Process termination can leave an ephemeral temporary directory until its container is discarded; do not reuse backup containers as general workspaces.

Objects use only `mahamm/postgres/v1/<UTC timestamp>_<UUID>.enc`. Upload must succeed and `HeadObject` must match its ciphertext size and SHA-256 metadata. The tool then downloads the stored object and compares its actual byte length and SHA-256 against the original ciphertext before retention begins. The restore additionally authenticates GCM and checks the plaintext archive hash. Retention deletes only recognized objects in this fixed prefix whose provider modification time is strictly more than 30 days old, never attachments, unfamiliar names or the current upload. Pagination, deletion or partial-delete errors cause a nonzero exit. A retention failure can leave extra old backups while preserving the newly uploaded archive. Railway buckets provide neither server-side encryption nor lifecycle configuration, so these controls run in the tool.

## Restore drill

Run the restore on a trusted local machine with Node 24, PostgreSQL 16 `pg_restore`, bucket credentials and the matching offline encryption key available as environment variables. Alternatively use the backup image with host networking on a Linux host so the isolated PostgreSQL listener is its loopback address.

Create a new scratch PostgreSQL 16 instance bound only to loopback on an explicitly chosen port other than 5432/5433. Create an empty database named `mahamm_restore_<suffix>`, with a lowercase ASCII alphanumeric/underscore suffix. Set `RESTORE_DATABASE_URL` explicitly to this database; the tool accepts only `localhost`, `127.0.0.1` or `::1` and an explicit port other than 5432/5433. It never uses `DATABASE_URL` or the source URL as a restore default, and refuses existing user relations, functions, types, schemas or extensions. Use a fresh isolated instance, not the application's development/test database server.

Choose the latest successful managed object key from backup-service output or the private bucket listing. Supply only that nonsecret object key as the argument:

```sh
node tools/restore-backup-cli.mjs mahamm/postgres/v1/2026-11-11T07-00-00-000Z_00000000-0000-4000-8000-000000000001.enc
```

The example is a key shape, not a guaranteed existing object. The downloaded archive must pass version/header checks, GCM authentication, manifest validation, archive byte length and SHA-256 verification before any target database operation. `pg_restore --list` validates its format, then `--single-transaction --exit-on-error --no-owner --no-privileges` restores it. No `--clean`, `--create`, database drop or table deletion is used. The tool compares every public-table row count and the schema fingerprint against the encrypted source manifest. A mismatch fails the drill even if PostgreSQL restored the archive successfully; leave that isolated instance for diagnosis and use a fresh one for another attempt.

After successful aggregate verification, an authorized operator should spot-check a few known records locally without logging private titles/descriptions. Record the object key, source creation instant, success/failure, schema hash and aggregate counts in the runbook. Dispose of only the explicitly created scratch container/database and downloaded ephemeral files. Repeat quarterly and after backup-format, provider or PostgreSQL-major changes. Actual disaster recovery promotion or overwriting an application database is a separate reviewed operation; this drill tool deliberately cannot perform it.

## Validation and failure handling

`tests/unit/backup.test.ts` covers real encrypted binary/Arabic round trips, tampering/wrong keys/truncation, archive hashes, nonce uniqueness, upload/head failure suppression of pruning, 30-day boundaries, scoped retention and pagination failures, unsafe/nonempty targets, restore failures and schema/count mismatches. CLI subprocess tests ensure nonzero sanitized errors without credential disclosure. Unit stores are in-memory fakes; the provider upload/download and scratch PostgreSQL drill must also be exercised before deployment acceptance.

On 11 November 2026, all 50 focused backup tests, owned ESLint, formatting and TypeScript checks passed. The final image (Node 24.22.2/PostgreSQL 16.15) completed a real local `pg_dump` → encrypted-store read-back → decrypt → `pg_restore` drill in the new loopback-only `mahamm-p0-08-restore-drill` container. All 22 public-table counts and the schema fingerprint matched, a synthetic private Arabic record matched exactly without logging its values, and a repeated restore into the occupied destination was refused. This local store was in memory; the live Railway bucket round-trip is separate deployment evidence recorded in the runbook.

The dedicated image can be reproduced with:

```sh
docker build --file infra/backup.Dockerfile --tag mahamm-backup:p0-08 .
```

Treat any nightly nonzero result, missing successful nightly run, failed decryption or failed restore comparison as a backup incident. Investigate using sanitized stage codes, permissions and service configuration; never enable raw database/SDK error or archive-content logging to diagnose it. Restore the last independently verified archive if the newest fails. Keep the previous healthy backups while repairing the pipeline. Deployment IDs, provider evidence and the dated latest restore result belong in [the operations runbook](runbook.md).

Primary references: [PostgreSQL 16 pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html), [PostgreSQL 16 pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html), [S3 PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html), and [S3 HeadObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html).
