# P0-08 · Deployment, heartbeat and recovery

This milestone covers production operations, not task creation or staff rollout. D-48 records the user's explicit choice to retain Railway Hobby and replace Pro-only native volume backups with encrypted nightly dumps and verified restores.

## Acceptance ledger

| Requirement                 | Evidence and status                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Production web and database | Healthy at `https://web-production-ba935f0e.up.railway.app`; additive migrations ran. Account-name containment and isolated health are live in deployment `188cfc7f-8202-4a2e-8d37-01e8860d9af2`.                                                                                                                                                                                                                  |
| Company sign-in             | User screenshot confirms both Web callbacks; the user then confirmed real production Microsoft sign-in. Hosted entry exposes Microsoft only, no fixture controls; authorization request tenant/client/callback/scopes and S256 PKCE were independently checked without exchanging credentials.                                                                                                                     |
| Five-minute heartbeat       | Atomic insert, fixed UTC bucket key and duplicate/concurrent invocation verified locally. Two successive automatic runs at 08:15:40 and 08:20:39UTC exited normally and recorded distinct 08:15/08:20 bucket keys. The initial 08:10 deploy run is separate.                                                                                                                                                       |
| Nightly encrypted backup    | `0 23 * * *` UTC (02:00 Bahrain) configured. Deployment `98871447-ecf3-4515-9803-dfdfaecc6053` completed an off-schedule verification run on 11 Nov at 08:11 UTC: encrypted 48,219 bytes, uploaded-byte verification passed, no expired objects. Fixed managed-prefix 30-day retention is exercised by boundary/pagination/failure tests. The next nightly trigger is scheduled, not falsely reported as observed. |
| Restore drill               | On 11 Nov 08:12:26–08:12:31 UTC, the actual remote encrypted backup was downloaded and restored into a newly created loopback scratch database in 4.8 s. All 22 table counts and schema fingerprint matched, including one real User, one JobRun and one migration; no row contents were emitted. Production was untouched.                                                                                        |
| Deployment automation       | Native GitHub source connections succeed for all three services; Wait for CI is enabled. Web and jobs run migrations before activation. Final push-to-deploy proof and the switch from the validation branch to main are pending; no new token or plugin connection is needed.                                                                                                                                     |

## Validation recorded so far

- Local production build and both Docker images pass. The web image builds without private environment files or credentials.
- Lint, formatting and TypeScript pass for the implemented sources; final combined checks follow the health-pool isolation change.
- Full unit/integration suite passes 836 cases in 30 files after health isolation; statements 97.24%, branches 95.96%, functions 99.09%, lines 98.05%. Backup tooling has 50 focused failure/security cases.
- The full 37-case authentication suite passes after health deadlines were separated from the application pool. Initial CI on the preceding revision also passed all gates, including the 56-case gallery; final combined CI follows the account-name correction.
- The user's real-name overflow was reproduced with synthetic long names. The original layout failed the new containment assertion; the fix passes four English/Arabic × light/dark cases across phone, tablet and expanded/collapsed desktop, preserving the full accessible name, 32 px avatar and 16 px chevron. Authentication discovery is now 41 cases; the prior37 and new4 have each passed locally.
- All 52 production browser cases pass, including English/Arabic, phone/desktop, hydration, exact trusted nonces, enforcing rejection of parser-inserted scripts and fresh nonces after reload.
- A keyboard test now waits for enabled/focused controls before input. J1's initial redirect uses the existing development refresh bound because the isolated server compiles Welcome on first access. The ordinary application pool retains its prior behavior; bounded health checks use a dedicated one-connection pool, with separate 5-second connection and query deadlines.
- Final local backup image: `sha256:237130fbb8ea37ad325c5dbb51832cc868a0fb1ca29c658486b2dae4d93ca2b3`, Node24.22.2/PostgreSQL 16.15. Local drill encrypted 48,234 bytes; schema fingerprint `e482d85263eceed8eab679305e925cb97c47acc2ea51d6ee7ea809470c5f2a10` matched. This synthetic local proof is separate from live recovery evidence.
- Live object: `mahamm/postgres/v1/2026-11-11T08-11-05-670Z_687c5f8d-9f96-4889-b9dd-a3833558e36e.enc`; live/restored schema fingerprint `00cc5e3bd12903132b1774745123db0477f9056a81ae14d32998eec174b52f90`. Next quarterly restore drill: 11 February 2027.

## File groups

- `src/server/jobs/*`, `tools/jobs-tick.mjs`, health service/adapter/API: bounded machine health and private scheduler CLI.
- `tools/backup*`, `tools/restore-backup*`, `infra/backup.Dockerfile`: encrypted consistent snapshots, storage, scoped retention and guarded recovery.
- `Dockerfile`, `.dockerignore`, `.railway/*`: reproducible images, private-value preservation, resource settings and native GitHub releases gated on CI.
- `src/proxy.ts`, root layout: nonce CSP and HTTPS security headers, preserving prepaint theme behavior.
- Unit/integration/browser tests: concurrency, HTTP failure behavior, archive tampering, storage errors, restore boundaries and browser security/readiness.
- `.env.example`, architecture/build plan/decisions, [runbook](runbook.md), [backup tools](backup-tools.md): operations and the user-approved backup change.

Two dependencies are justified: pinned `@aws-sdk/client-s3` for supported signed/streamed object operations and error handling; development-only `railway` for the provider's current IaC format. There is no schema migration or runtime AI dependency. No native volume-backup schedule or Pro subscription upgrade is claimed.
