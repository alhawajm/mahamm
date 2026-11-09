# P0-01 · Repository scaffold and CI

Implemented the Next.js App Router foundation with strict TypeScript, pinned pnpm dependencies, token-driven Tailwind, bilingual messages, local Postgres configuration, and automated quality gates.

## Scope

The root page is a minimal branded foundation. It does not implement Sign in, My Day, tasks, permissions, persistence, or jobs. The approved interactive design preview remains in `design/preview/`. Locale/theme cookies exist only to exercise the scaffold in both directions/themes; P0-05 still owns full user preference behavior.

D-28 clarifies the original fresh-clone criterion: P0-01 checks install/dev/build/tooling and healthy local Postgres. Real migrations/seed and scheduler commands are verified in P0-02/P0-08, respectively. No fake passing commands or feature journeys were added.

## Local evidence

| Criterion | Verification |
|---|---|
| Strict application scaffold | `pnpm typecheck`, `pnpm build`; App Router root renders translated brand/name/tagline |
| Formatting and lint | `pnpm format:check`, `pnpm lint`; local translated-JSX, semantic-color and logical-layout rules run with ESLint 10 |
| Guard behavior | 59 unit/tooling tests; 100% guard/rule line and function coverage. Business-code thresholds remain configured for later code |
| Palette class fails | A temporary `bg-blue-500` source probe caused `pnpm build` to exit 1 before compilation. Configured ESLint stdin proof exited 1 with `mahamm/semantic-colors` |
| Physical class fails | A temporary `ml-4` source probe caused `node tools/check-rtl-classes.mjs` to exit 1 |
| Real source is clean | Temporary probe files removed; semantic/logical source passes both gates. Missing source directories fail closed |
| Token accessibility | All 76 enumerated token contrast checks pass; this remains a fixed-pair check rather than a claim about every future component |
| Bilingual/theme/responsive root | Eight Playwright smoke tests pass: English/Arabic × light/dark × 375×844/1440×1000, with zero axe violations and no page errors/horizontal overflow |
| Fonts | Browser inspection confirms Montserrat 600/400 for English and Tajawal 700/400 for Arabic; Arabic leading is 1.7. Six local subset faces retain the preview's provenance |
| Local Postgres | `docker compose config --quiet`, `docker compose up -d db`, `pg_isready`, and a version query confirm healthy Postgres 16.14 on loopback port 5433 |
| Dev command | `pnpm dev --hostname 127.0.0.1` starts successfully; browser inspection exercises the served route |

Hosted CI and clean-checkout evidence are attached to the P0-01 pull request. CI runs frozen install, format, lint, types, token checks, unit tests, production build, and real bilingual scaffold browser tests. It does not claim J1–J10 or business integration coverage before those features exist.

## Files and implementation choices

- Application/configuration: `src/app`, `src/i18n`, `messages`, Next/TypeScript/PostCSS/package configuration, a pinned lockfile, and tracked architectural placeholder directories.
- Design enforcement: mapped Tailwind utilities, fail-closed source checkers, local ESLint rules, and focused tooling tests. Removing the palette alone would silently leave invalid classes unstyled, so build and lint explicitly reject them.
- Infrastructure/tooling: `.env.example`, Postgres Compose, CI, Dependabot, formatting, test configuration, and ignore rules.
- Documentation: current setup, task boundary, and D-28–D-31 decisions. The initial scaffold is split into foundation/configuration and guard/test commits for review; the generated lockfile and explicit token map account for much of the file volume.

No dependency outside the documented stack was required; custom ESLint rules use existing ESLint/Node APIs. Current supported-version rationale and primary-source links are in `development.md`. Next.js automatic agent-file generation is disabled so running development does not rewrite the project's instructions.

## Follow-ups in their assigned tasks

P0-02 supplies actual schema/migrations/seed, P0-03 the clock helpers, P0-04 Microsoft authentication/permissions, P0-05 full locale/theme/font preference acceptance, and P0-07 the app shell. Production hosting, scheduler and restore evidence remain P0-08. Existing product ambiguities stay recorded for resolution before the affected features; none was silently resolved here.
