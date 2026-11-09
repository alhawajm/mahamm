# Local development · P0-01

P0-01 establishes the Next.js repository, design guards and CI. The root page is a bilingual brand scaffold. Authentication, task services and the product screens remain later build-plan tasks. Database migrations and seed data arrive in P0-02; the scheduler arrives in P0-08. The `db:migrate`, `db:seed` and `jobs:tick` commands in `AGENTS.md` describe those future tasks and are not implemented yet.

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
pnpm dev
```

Open <http://localhost:3000>. The ignored `.env` contains public local-development database fixtures and empty placeholders for future credentials. No Microsoft credentials are needed to run this scaffold.

Postgres 16 is bound to loopback at **127.0.0.1:5433**, leaving any existing service on port 5432 alone. The initial local container reports PostgreSQL 16.14; Compose tracks the `postgres:16-alpine` image line. If 5433 is occupied, change `POSTGRES_PORT` and both `DATABASE_URL` and `DIRECT_URL` in `.env` together. `docker compose ps` shows container health. The current scaffold does not query the database.

## Run the checks

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm check:contrast
pnpm test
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
- **Locale/theme smoke wiring:** `NEXT_LOCALE=ar` selects Arabic; other values fall back to English. `MAHAMM_THEME=light` or `dark` sets an explicit theme; otherwise CSS follows the system. These cookies exercise scaffold rendering. Profile-backed preferences, settings controls and full P0-05 behavior are still pending.

## Dependency maintenance

Dependabot keeps weekly grouped minor/patch updates. Major version updates for `typescript` and `@types/node` are deferred for manual compatibility review: the current compiler is TypeScript 6, and Node types must match the Node 24 runtime (D-29/D-32). The groups' `update-types` setting controls grouping only; the explicit `ignore` entries prevent those two major upgrade attempts. Other dependency and security-update settings remain unchanged.

The [first dependency-update run](https://github.com/alhawajm/mahamm/actions/runs/42618987544) attempted TypeScript 7.0.2 and Node types 26.6.6, but its actual lockfile-generation failure was `ERR_PNPM_NO_MATURE_MATCHING_VERSION`: already-pinned `@tailwindcss/postcss@4.3.5` was younger than Dependabot's three-day release-age window. This was a temporary release-age restriction, not an application CI failure or evidence of a registry outage. Keep that protection; retry updates after the pinned release has aged into the window. Do not bypass it with exclusions or a zero cooldown.

## Separate design preview

The interactive design artifact remains at <http://127.0.0.1:4180/design/preview/> when its separate server is running. It uses temporary review data and is independent of the Next.js app on port 3000. Start it from the repository root with `python -m http.server 4180 --bind 127.0.0.1`; see [the preview instructions](../design/preview/README.md). Its current review status does not imply implementation or sign-off of the complete application.
