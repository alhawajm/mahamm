# P0-02 · Database schema and seed validation

P0-02 implements the binding storage model and deterministic development/test data. It introduces no task API, authentication flow or product screen. The active checkout is `C:\Project\Mahamm`; the user-requested copy preserves the original Desktop folder.

## Acceptance evidence

| Criterion | Verification |
|---|---|
| Schema and first migration | Prisma 7.10.1 validates and generates the client. The additive initial migration creates 20 models, nine enums, seven calendar-date columns and 28 UTC instant columns. It applies successfully to local PostgreSQL 16 development and test databases. |
| Task/Project search storage | `searchText` exists on both models; migration enables `pg_trgm` before creating both GIN `gin_trgm_ops` indexes. Integration tests inspect the installed extension/indexes. |
| Repeatable seed | `pnpm db:seed` runs twice successfully. The real database suite compares every public table value before/after a second seed, including timestamps, migration metadata, audit records and implicit project/department links. Comparisons report hashes rather than private content. |
| Required seed scenarios | Integration tests verify 60 tasks, nine named placeholder users, four departments, three projects, 17 template items/settings, rollover count three, blocked/review/overdue examples, a PENDING request from Hassan, and exactly two private tasks. |
| Historical and planned work | 24 completed tasks cover 12 completed Bahrain work weeks. Exactly 17 tasks link to the event template. Four planned-today owners have matching deterministic DayPlans and PLANNED audit entries; there are 140 audit records. |
| Data safety | Seed writes use transactional upserts; Activity only uses append-only inserts with duplicate skipping. Production seeding is rejected before writes, with unchanged full-table snapshots. Audit IDs have no foreign keys, preserving history during the later creator-delete flow. Tests require explicit `TEST_DATABASE_URL` ending in `_test`. |
| Local quality | Frozen install, formatting, lint, types, schema validation, all 69 tests, production build and all 76 enumerated token-contrast checks pass. |
| Existing interface regression | Eight Playwright smoke tests pass across English/Arabic, light/dark and phone/desktop, with zero axe violations. These remain scaffold checks rather than product-journey coverage. |
| Generated-code boundary | Generated Prisma output is ignored and rebuilt. Two new CLI regression cases prove nested authored `components/generated/prisma` files remain checked; only the source root's generated client is excluded. |

Hosted CI and a fresh-checkout generation/build check are recorded on the task pull request. The workflow now starts PostgreSQL 16, applies committed migrations, and runs the same integration suite before the production build/browser checks.

## Review groups and technical choices

- Schema/infrastructure: `prisma/schema.prisma`, initial SQL migration, Prisma configuration, server-only database singleton, pinned adapter/driver dependencies, generated-output boundaries and CI PostgreSQL service.
- Fixtures/tests: typed fixture data, side-effect-free seed function, local-only CLI, eight integration tests and two generated-directory regression cases.
- Documentation: development/migration/test commands, validation notes, setup/README checkpoint and decisions D-33–D-36.

The review is split into schema/infrastructure and fixtures/tests/docs commits. Generated migration SQL and lockfile changes account for much of the diff size; the task remains one build-plan ID and one PR.

Prisma's PostgreSQL adapter requires `pg` and its TypeScript types; `tsx` runs the seed CLI. `server-only` prevents client imports of the application database wrapper. These are technical plumbing for the documented stack, with exact versions pinned. Node 24 loads local environment files without an additional dotenv dependency. Version-specific Prisma engine install allowances stay narrow.

## Limits and follow-ups

Fixture identities use reserved `.invalid` emails and synthetic Microsoft IDs. Sample holidays are explicitly labeled development examples, not an official calendar. Arabic persona names are sample content; no new UI translation needs review in this task.

The seed's lowercased English search text is fixture data; later services must maintain the documented Arabic normalization and permission filtering. Due-date acceptance rules, task visibility, lifecycle transitions and the creator-delete window remain their named service/authentication tasks. This migration does not claim those behaviors are implemented or expose private task data through application endpoints.
