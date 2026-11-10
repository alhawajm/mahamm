# P0-04 · Authentication and permissions validation

The authentication foundation adds a single-tenant Microsoft provider, immutable-oid identity resolution, current database session state, a fixture-only local provider and central permission/query filters. Real company Microsoft sign-in is now verified locally after correcting the Entra member claim and sign-in scope declarations. The user confirmed the session, and a read-only database check confirms the approved active ADMIN identity.

| Acceptance criterion | Verification |
|---|---|
| Every permission-table row | Unit matrix covers all four roles, owner/requester/creator relationships, project ownership, self/other counts and statistics, weekly decisions, template/admin access and D-40 direct assignment. Missing/inactive actors, unknown actions and malformed resources deny access. |
| Private tasks stay owner-only | Real PostgreSQL tests check all nine personas, both private fixtures, list/lookup/count queries and combined OR conditions. Managers, executives and admins cannot see another person's private task. |
| Single-tenant identity/bootstrap | 28 rollback-only PostgreSQL tests verify issuer/tenant/oid/member validation before DB access, strict object-ID validation, first-creation-only email+OID admin bootstrap, existing inactive/profile/role preservation, collisions without email linking, concurrent creation and injected timestamps. |
| Current roles/preferences and revocation | Callback tests plus real HTTP sessions prove fresh DB role/locale/theme reads, ignored client role updates and missing/inactive revocation. Cookies are bound to enabled provider and configured tenant. Auth.js's generated provider-user ID is explicitly mapped to the persisted Mahamm ID. |
| Test provider absent in production | Factory tests force `AUTH_TEST_MODE=1` with `NODE_ENV=production` and verify no credentials provider. Previously test-issued cookie provenance cannot refresh when that provider is disabled. Only named synthetic fixture personas can use local test login. |
| Sign-in works locally | Eight serial API tests run the actual Next development server and Auth.js routes: CSRF cookie/token flow, valid Ali identity, forged identity/role fields, invalid personas, invalid CSRF, fresh preferences/roles and deactivation. Fixtures are restored; the dedicated server is stopped afterward. |
| Real company sign-in and admin bootstrap | The user saved the reviewed Entra correction, completed a fresh Microsoft login and confirmed `/api/auth/session` shows their user. The unchanged resolver accepted the tenant-member token; a read-only database lookup confirms the approved object ID has active `ADMIN` status. |
| No unsolicited Graph calls | Provider profile mapping is pure and returns no photo; unit tests stub fetch and prove it is not called. No real Microsoft/Graph credentials or tokens are used by automated tests. |

The merged foundation passed frozen install, lint/format, types, production build, all **485 unit/integration tests**, eight production scaffold browser tests and eight local auth HTTP tests. Auth policy modules have 100% statement/function/line coverage and 98.97% branch coverage; a permanent 95% gate covers these modules. All 76 enumerated token-contrast checks passed. Hosted CI runs these gates on task PRs.

The live-setup follow-up adds twelve helper tests; all **497 unit/integration tests**, eight scaffold browser tests and eight local auth HTTP tests pass, along with lint, formatting, type checks and hosted CI. This is automated-test evidence, separate from the real local company-login evidence above.

The private setup helper accepts one JSON line through stdin, validates identifiers/credential shape, preserves unrelated environment settings and the existing cookie secret, disables fixture login, and protects the replacement `.env` before writing it. Errors do not echo input. Development request-URL logging is disabled so callback codes and private search input are not written to Next's incoming-request log.

The configured local server exposes only the Microsoft provider. Its outgoing authorization request uses the expected tenant/client, exact localhost callback, four requested scopes and S256 PKCE. The live test was completed in the user's local browser.

The original downloaded manifest had null optional claims and only Graph `User.Read` declared. Temporary boolean-only diagnostics confirmed the missing `acct` caused Access Denied under D-39. The reviewed correction adds ID-token `acct` plus `openid`, `profile` and `email`, preserving every unrelated field. The user confirmed Portal Save and a fresh successful login. The unchanged resolver requires `acct=0` before creating an identity; the approved active ADMIN record and user-confirmed session establish the effective repair. Temporary instrumentation is removed and no authentication policy was changed.

## Review groups

- Identity/permissions: `identity.ts`, `permissions.ts`, fixture persona boundary, isolated PostgreSQL tests and permission matrix.
- Framework wiring: Auth.js configuration/environment parsing, JWT/session callbacks, lazy server DB access, Node route and session types.
- Verification/documentation: provider/configuration unit tests, dedicated API sign-in harness/CI step, translated developer-provider labels, environment contract and D-38–D-40.

The change is split into focused commits under one task ID. No session/account migration is needed for JWT sessions. Auth.js v5 remains a prerelease: the exact reviewed beta32/core0.41.3 pair supports the pinned framework and includes current published fixes; this choice is explicit in D-38.

The user delegated the Chairman policy to established task-tool practice. [ClickUp permissions](https://help.clickup.com/hc/en-us/articles/6309221065495-Permissions-in-detail), [Planner assignment](https://support.microsoft.com/en-gb/planner/assign-people-to-tasks), and [Asana's official task schema](https://raw.githubusercontent.com/Asana/openapi/master/defs/asana_oas.yaml) support direct assignment without an executive-only approval gate. D-40 therefore gives managers/executives/admins the same explicit capability while preserving Mahamm's ordinary Inbox capture and due-date/notification rules. Actual creation/lifecycle behavior remains the task-service work.

The added Arabic strings are developer-only provider/persona labels. Branded entry screens, app-wide route protection and product navigation remain P0-07. Private local credentials are configured with fixture login off. [Setup progress](setup-progress.md) records the verified local member login/admin bootstrap, public identifiers and secret expiry. Production login remains P0-08; Microsoft mailer/Graph delivery remains later work. No task lifecycle API or production deployment is introduced here. Guest rejection is covered by automated policy tests, not a live guest account.
