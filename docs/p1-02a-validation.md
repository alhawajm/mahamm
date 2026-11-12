# P1-02a · Project service, metrics and API

The project service/API is implemented against [the build-plan criteria](07-build-plan.md) and D-62/D-63. This is the initial local validation record; the task PR handoff records subsequent browser, CI and release results. The unit/database, static and credential-free build checks below passed. Remaining checks are explicit below. S09/S10 staff UI is P1-02b; this record does not claim the parent Projects milestone complete.

## Implemented contract

Strict project schemas/DTOs in `src/lib/projects.ts` feed thin `/api/projects` routes and `src/server/services/projects.ts`; `project-transaction.ts` supplies the Serializable transaction boundary and whole-decision retry, including fresh actor/role checks. Permissions remain centralized in `src/server/auth/permissions.ts`. The pure `src/lib/project-metrics.ts` uses explicit clock/holiday/threshold input. No schema, dependency, membership settings or scheduled jobs are added.

| Endpoint | Contract |
| --- | --- |
| GET/POST `/api/projects` | List by department/type/Owned by me; create with actor-default owner. |
| GET/PATCH/DELETE `/api/projects/[projectId]` | Read visible accepted work/People/metrics; owner/management property changes; empty-only deletion. |
| POST `/api/projects/[projectId]/pin` | `{pinned}` for the current actor only, including stored archived pins. |
| POST `/api/projects/[projectId]/archive` | `{archived}` for owner/management; preserves tasks, workflow, history and pin rows. |

The HTTP boundary uses strict inputs, server-derived identity, same-origin mutation checks, bounded JSON and no-store responses. DTOs omit `searchText`, expose ISO instants/calendar dates, and include active-state metadata for historical people. S10 task filters select owner/due/blocked work without changing project-wide visible metrics or People.

All task-derived data combines ACCEPTED and `visibleTasksWhere(actor)` using AND. Private non-owner work contributes no content, count, health or People signal; PENDING/DECLINED work is excluded. Derived People comprises project owner plus owners/helpers of visible accepted tasks. Progress is accepted DONE/non-dropped, with an empty ratio of zero; event risk windows include Bahrain today..+7/+14. Past dates alone do not trigger countdown risk.

Deletion requires no tasks of any privacy/acceptance/status and no recurrence definitions; generic CONFLICT/409 exposes no hidden counts. Archive leaves existing task operations available, while new task links reject archived projects. Department IDs have set semantics; property/status no-ops preserve timestamp/history. Meaningful changes append fields-only PROJECT_CREATED/UPDATED/ARCHIVED/RESTORED/DELETED audit atomically, preserving historical identifiers after deletion.

## Recorded local evidence

| Check | Observed result / remaining work |
| --- | --- |
| Complete unit/integration run | **2,191 tests in 46 files passed.** Focused counts below overlap this total and are not additive. |
| Project real-PostgreSQL integration | **34 cases passed**, included above. Covers permissions/privacy, accepted inclusion, references/filtering, no-ops, preservation, deletion restrictions, fields-only audit rollback and concurrent edits. A synchronized delete/create race passed with one winner and linkage preserved. |
| Pure metric rules | **46 passed; 100% statements, branches, functions and lines.** Includes injected-time and event/date boundary rules. |
| Project HTTP helper unit checks | **63 passed.** These are pure route-helper tests, not the pending real fixture-session API run. |
| Static checks | Lint, formatting, full typecheck, contrast, RTL and design-token checks passed. |
| Production build | Credential-free production build passed. |
| Capture performance | Two local checks **failed: p99 3.7452 ms and 11.5497 ms**, against the unchanged **p99 < 1 ms** gate. Parser source is unchanged. No cause or passing result is claimed. The same CI gate must pass before merging. |
| Local isolated-auth API run | **Pending:** 57 configured cases, including six new project API cases across en/ar. |
| Local production browser/API run | Initial run: **49 passed, three phone cases timed out** (two protected-entry sweeps and one delayed-hydration check). Those cases are being rerun in isolation with unchanged assertions/timeouts; no passing recheck is claimed in this snapshot. |
| CI / deployment | Pending; observed task PR/main CI and exact deployed-revision/health evidence belong in the task PR handoff. |

| Coverage | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| Combined `src/server/services` | 97.47% | 95.46% | 100% | 98.7% |
| Project service | 97% | 93.28% | 100% | 99.32% |

Real database fixtures are synthetic and restricted to an explicit PostgreSQL `_test` database. The pending auth suite uses fixture sessions only, UUID-scoped task/project cleanup and surviving append-only Activity; it does not use real Microsoft credentials. Parser-resolved `#project` linkage is exercised through the task API in that suite; full capture UI end-to-end remains P1-03. Board and advanced event countdown/timeline/templates remain P1-09/P3-05. No new staff UI, usability study or visual snapshot result is claimed here.
