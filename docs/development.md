# Local development

P0-01 establishes the Next.js repository, design guards and CI; P0-02 adds database storage/fixtures, P0-03 the Bahrain clock/calendar, and P0-04 authentication/permissions. The root page remains a bilingual brand scaffold; task services and product screens are later build-plan tasks. The scheduler and `jobs:tick` remain P0-08.

## Start a fresh clone

Use Node.js **24.x**, pnpm **10.34.9**, and Docker with Compose. The package manager is pinned in `package.json`; use an existing matching installation. If pnpm is unavailable but Corepack is installed, `corepack pnpm` can replace `pnpm` in the commands below without installing a global shim. On Windows, use `pnpm.cmd` if PowerShell blocks the `pnpm.ps1` shim.

From the repository root:

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
```

Copy `.env.example` to `.env` (`Copy-Item .env.example .env` in PowerShell, or `cp .env.example .env` in a POSIX shell), then run:

```sh
docker compose up -d db
pnpm db:migrate:deploy
pnpm db:seed
pnpm dev
```

Open <http://localhost:3000>. A fresh copy of `.env.example` contains public local-development database fixtures and empty credential placeholders. No Microsoft credentials are needed to run this scaffold. Existing private `.env` files may contain real credentials; never commit them. See [setup progress](setup-progress.md) for the current live-registration status.

Postgres 16 is bound to loopback at **127.0.0.1:5433**, leaving any existing service on port 5432 alone. The initial local container reports PostgreSQL 16.14; Compose tracks the `postgres:16-alpine` image line. If 5433 is occupied, change `POSTGRES_PORT` and both `DATABASE_URL` and `DIRECT_URL` in `.env` together. `docker compose ps` shows container health. The current scaffold does not query the database.

## Database workflow

`pnpm install` generates the Prisma client from the committed schema. Generation and production builds work without database credentials; queries and database commands require their explicit URLs. `pnpm db:migrate` creates development migrations when changing the schema; use `pnpm db:migrate:deploy` to apply the committed migration history. Never use `db push` as a deployment substitute.

The seed is a fixed **28 October 2026, 10:00 Bahrain** fixture: four departments, nine placeholder people, three projects, sixty tasks, a seventeen-item event template and sample 2026 holidays. It is for local development and tests. Its synthetic emails and Microsoft IDs are not real staff accounts. Re-running it restores named fixtures without deleting unrelated rows; activity records are inserted only when absent. Do not use fixtures as production onboarding. Seed execution rejects production/Railway environments; the CLI also rejects remote database hosts. Sample holidays must be replaced with the official calendar before rollout.

Integration tests require `TEST_DATABASE_URL` and a database name ending in `_test`. They never fall back to `DATABASE_URL`. Create the local test database once:

```sh
docker compose exec -T db createdb -U mahamm mahamm_test
```

Apply the committed migrations to that database before `pnpm test`. In PowerShell, temporarily select the explicit test URL for both Prisma URL variables, preserving the caller's environment:

```powershell
$savedDatabaseUrl = $env:DATABASE_URL
$savedDirectUrl = $env:DIRECT_URL
try {
  $env:DATABASE_URL = 'postgresql://mahamm:mahamm-local-only@127.0.0.1:5433/mahamm_test?schema=public'
  $env:DIRECT_URL = $env:DATABASE_URL
  pnpm.cmd db:migrate:deploy
} finally {
  $env:DATABASE_URL = $savedDatabaseUrl
  $env:DIRECT_URL = $savedDirectUrl
}
```

On POSIX shells, prefix that command with `DATABASE_URL='<test URL>' DIRECT_URL='<test URL>'`. If local Docker credentials or port change, use the matching URL from your ignored `.env`. Existing database creation can be skipped; no reset or drop is needed. CI uses a fresh PostgreSQL 16 service, applies migrations, and runs the same real database integration tests.

## Run the checks

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm check:contrast
pnpm test
pnpm check:capture
pnpm build
pnpm exec playwright install chromium
pnpm e2e
```

`lint` includes the semantic-color and logical-layout checks; `build` also enforces them. `test` runs Vitest with coverage. On Linux, browser installation may also need `pnpm exec playwright install --with-deps chromium`.

Playwright starts the production server, so build before running `e2e`. Stop an existing development server on port 3000 when checking the production build. Smoke tests cover English/Arabic, light/dark and phone/desktop, with accessibility checks. They do not establish completion of the later J1–J10 journeys.

CI runs these gates on pull requests and pushes to `main`. Check the actual workflow result before treating a revision as passing.

## Scaffold wiring and version choices

- **Next.js 16.4.5 / React 19.3.1:** App Router, TypeScript strict, REST/service boundaries reserved for later tasks. Linting uses the ESLint CLI; Next 16 removed `next lint`. [Next installation](https://nextjs.org/docs/app/getting-started/installation)
- **TypeScript 6.0.3:** keeps the compiler API required by current tooling. TypeScript 7.0 has no compiler API, and the installed typescript-eslint line supports `<6.1.0`. [TypeScript 7 announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/), [supported tooling versions](https://typescript-eslint.io/users/dependency-versions/)
- **ESLint 10.14.0:** supported by `eslint-config-next@16.4.5`. `pnpm-workspace.yaml` contains exceptions for three exact plugin versions whose peer labels still exclude ESLint 10; strict peer checking remains enabled. Review those exceptions when upgrading the plugins. ESLint 9 is EOL. [Next ESLint support](https://nextjs.org/docs/app/api-reference/config/eslint), [ESLint release support](https://eslint.org/version-support/)
- **pnpm 10.34.9:** remains within Dependabot's documented pnpm support. Dependency versions and the lockfile are committed; use frozen installs. [Dependabot support](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference)
- **Tailwind 4:** `@tailwindcss/postcss` compiles the styles; theme utilities map to `design/tokens.css`, and the default color palette is removed. Design guards reject raw/palette colors and physical left/right classes. [Tailwind theme variables](https://tailwindcss.com/docs/theme)
- **Fonts:** `src/app/fonts.ts` uses `next/font/local` with the existing Tajawal/Montserrat WOFF2 subsets from `design/preview/fonts/`. Their licenses, provenance and checksums stay alongside the files. This reuses the committed assets and avoids external font downloads during builds. [Next font module](https://nextjs.org/docs/app/api-reference/components/font)
- **Locale/theme preferences:** active profiles override `NEXT_LOCALE` (`en`/`ar`) and `MAHAMM_THEME` (`system`/`light`/`dark`) cookies. Before login, locale follows a valid cookie, then browser-language negotiation, then English; theme follows a valid cookie or System. The scaffold exposes the reusable language/appearance controls; full Welcome/Settings navigation remains P0-07 and later screens. Authenticated saves use same-origin `PATCH /api/me/preferences`, derive the user from the session, preserve unrelated profile fields and mirror cookies only after success. Anonymous saves stay on the device. System keeps following OS changes, including before hydration.

## Time helpers

`src/lib/time.ts` is the shared boundary for business dates; its functions take explicit dates/instants and holiday sets. `src/lib/clock.ts` supplies `systemClock` for application boundaries and `fixedClock` for tests. Services must receive a clock rather than reading ambient time themselves. Calendar strings are `YYYY-MM-DD`; database adapters should preserve the date column's calendar value instead of interpreting it as a user's local instant. The detailed validation and interval contracts are in `05-data-model-and-rules.md` §1.

`date-fns@4.4.0` and `@date-fns/tz@1.5.0` are pinned from the documented stack. Explicit timezone contexts prevent the development/CI host from changing business dates. Built-in Monday–Friday business-day helpers are unsuitable for Bahrain's Sunday–Thursday calendar. Primary references: [timezone API](https://github.com/date-fns/tz), [date-fns timezone support](https://blog.date-fns.org/v40-with-time-zone-support/), [default business-day semantics](https://date-fns.org/v4.4.0/docs/addBusinessDays).

The three date-fns helpers use their public function subpaths to keep cold Node probes small. Vitest runs fixture-owning files sequentially against the shared test database; identity/preferences suites establish their connection in setup before timed rule assertions. Existing calendar assertions and rule-test timeouts remain unchanged. [Presentation validation](p0-05-validation.md) records the startup evidence and browser/Lighthouse checks.

## Capture parser

`parseCapture` from `src/lib/capture` is a pure client-safe engine. Supply the current user ID, an explicit `now` instant and matching Bahrain `today`, active user/project lookup data, holiday date set and locale. It recognizes both languages in either locale, preserves original title spelling and returns source ranges plus machine warning codes. Candidate lists and `needsResolution` are inference results; future capture UI/task services must resolve choices, validate the title and enforce permissions before saving. This module performs no queries or writes.

Run `pnpm check:capture` without coverage instrumentation to benchmark a ten-person synthetic dataset. The gate checks the 99th percentile below 1 ms over 20,000 individual calls after warmup; mean and maximum are also reported, with OS scheduling/GC interruptions visible. Golden cases live verbatim in `tests/unit/capture.golden.test.ts`; date, syntax and additional parser tests cover edge cases. See [parser validation](p0-09-validation.md).

## Sign-in and permissions

Auth.js uses JWT sessions and the existing Prisma User model. `src/server/auth/auth.ts` exposes the Node handlers and `getActor()`; services use that current database actor with `can()` and combine every task query with `visibleTasksWhere(actor)` using `AND`. Private tasks remain owner-only for every role, including administrators. General edit permission does not authorize lifecycle transitions or owner changes. `task.changeOwner` is a separate manager/executive/admin permission; ordinary capture remains an Inbox request (D-40).

The reviewed v5 pin is `next-auth@5.0.0-beta.32` with `@auth/core@0.41.3`. This is explicitly a prerelease, matching the specified v5 architecture and Next 16/React 19 support. Published Auth.js advisories list these versions as patched; upgrade deliberately. See the [v5 guide](https://authjs.dev/getting-started/migrating-to-v5) and [security advisories](https://github.com/nextauthjs/next-auth/security/advisories).

For real Microsoft login, configure the single-tenant app/secret/issuer variables and `AUTH_SECRET`. The issuer must be `https://login.microsoftonline.com/<tenant-guid>/v2.0`; `/common`, `/organizations` and incomplete settings are rejected. Add optional ID-token claim `acct` to the Entra registration: only verified member tokens (`acct=0`) with matching issuer/tenant and valid immutable `oid` are accepted. Missing claims and guests are rejected before database access. Initial admin creation requires **both** `ADMIN_EMAILS` and `ADMIN_MICROSOFT_OIDS`; email alone never grants a role. Get the object ID from the trusted company directory. Existing roles, preferences, profile and inactive status are preserved. IDs are never linked by email, and email collisions deny access. Primary references: [Microsoft ID-token claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference), [optional claims](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference).

The provider overrides default Graph photo fetching. Sessions reload role/locale/theme/active state from the DB on each read; client updates cannot change privilege, and missing/inactive users lose the session. Changing the configured tenant or disabling the test provider also invalidates cookies issued for that provenance. The company registration and private local credentials are configured, with real Microsoft sign-in and the approved active ADMIN bootstrap verified locally; see [setup progress](setup-progress.md). P0-08 retains the production live-account deployment gate.

Local test sign-in uses only the nine fixed `.invalid` personas. To use the default development sign-in page manually, set a locally generated `AUTH_SECRET` and `AUTH_TEST_MODE=1` in ignored `.env`, start `pnpm dev`, visit `/api/auth/signin`, and enter a persona key such as `ali`. Keep `AUTH_URL` identical to the browser origin, preferably `http://localhost:3000`. The credentials provider is absent whenever `NODE_ENV=production`, even if the flag is `1`; do not add a production bypass.

`pnpm e2e:auth` exercises this flow automatically on its own `localhost:3104` development server. It generates an ephemeral secret without printing it, selects the explicit isolated test database, clears real Microsoft settings, preserves CSRF, tests role/preference refresh and revocation, then restores/reseeds fixtures and stops its own server. It uses API requests and isolated browsers with traces disabled so credentials/cookies are not retained in trace artifacts. Run after the migration/test setup above. CI runs it after the production scaffold browser suite. Branded/localized S01 and entry screens remain P0-07; the generic Auth.js test page is a developer interface.

## Dependency maintenance

Dependabot keeps weekly grouped minor/patch updates. Major version updates for `typescript` and `@types/node` are deferred for manual compatibility review: the current compiler is TypeScript 6, and Node types must match the Node 24 runtime (D-29/D-32). The groups' `update-types` setting controls grouping only; the explicit `ignore` entries prevent those two major upgrade attempts. Other dependency and security-update settings remain unchanged.

The [first dependency-update run](https://github.com/alhawajm/mahamm/actions/runs/42618987544) attempted TypeScript 7.0.2 and Node types 26.6.6, but its actual lockfile-generation failure was `ERR_PNPM_NO_MATURE_MATCHING_VERSION`: already-pinned `@tailwindcss/postcss@4.3.5` was younger than Dependabot's three-day release-age window. This was a temporary release-age restriction, not an application CI failure or evidence of a registry outage. Keep that protection; retry updates after the pinned release has aged into the window. Do not bypass it with exclusions or a zero cooldown.

## Separate design preview

P0-07's actual entry is `http://localhost:3000/`. Anonymous visitors reach `/sign-in`; first-time users reach `/welcome`, and completed users get the application shell. The main app uses real authentication; existing Microsoft registration/credentials are unchanged. In isolated nonproduction `AUTH_TEST_MODE=1` only, the sign-in page exposes Ali/Sara fixture choices. The production config never exposes this UI/provider.

The shell provides actual navigation and self-scoped Inbox/pin data. Task editors, search and notification behavior remain later work. The language/theme controls moved from the temporary scaffold into S01/Welcome/account preferences; old preference tests now exercise those real entry points. Use `pnpm e2e:auth` for the full fixture J1 and role suite (separate `_test` database; no simultaneous unit DB tests).

Opt-in `UPDATE_SHELL_SNAPSHOTS=1` with the J1 auth spec refreshes the latest My Day shell images under `design/review/phase-0` and saves temporary Welcome review images under ignored `design/.local/p0-07-entry`. The earlier `design/review/p0-07` images remain historical evidence. Normal checks do not rewrite snapshots. Persistent Turbopack development caching is disabled for reliable structural edits; production build caching remains enabled.

The [foundation review pack](phase-0-review.md) starts with one focused My Day preview and links its eight-way images. D-53 replaces unavailable production capture with plain status text; real capture and shortcuts remain P1-03. Welcome now focuses main content. The [UX method](ux-method.md) records research provenance, owner feedback and future staff validation; [P1-01 readiness](p1-01-readiness.md) records approved policies awaiting implementation.

During `pnpm dev`, open `http://localhost:3000/dev/preview` for the simple staff-facing review. `/dev/components` redirects there; developers opt into the complete UI-state gallery at `/dev/components?allStates=1`. All development review routes return 404 in production. Preview language/theme controls are tucked under Preview options and stay in browser memory. Example additions/completions and Undo never call a task API or database, and reload resets them. Run the locale/theme/viewport interaction matrix with `pnpm e2e:gallery`. Close other Next dev servers before running production build/e2e checks; the gallery runner reuses the local server, while CI starts its own anonymous development server.

To deliberately refresh the committed My Day review snapshots under `design/review/simple-preview`, set `UPDATE_UI_SNAPSHOTS=1` and run `pnpm exec playwright test --config playwright.gallery.config.ts tests/gallery/preview.spec.ts`. Earlier `design/review/p0-06` images remain historical. These are human review artifacts from the local Chromium/font environment, not cross-platform pixel baselines. Normal tests do not rewrite them.

The interactive design artifact remains at <http://127.0.0.1:4180/design/preview/> when its separate server is running. It uses temporary review data and is independent of the Next.js app on port 3000. Start it from the repository root with `python -m http.server 4180 --bind 127.0.0.1`; see [the preview instructions](../design/preview/README.md). Its current review status does not imply implementation or sign-off of the complete application.
