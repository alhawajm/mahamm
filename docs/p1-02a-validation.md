# P1-02a · Project service, metrics and API

The project service/API is implemented and published through [PR17](https://github.com/alhawajm/mahamm/pull/17), with passing PR/main CI and Railway services on main revision [2343a404e321acb633764cd1ecf47c1d6d6c3bb0](https://github.com/alhawajm/mahamm/commit/2343a404e321acb633764cd1ecf47c1d6d6c3bb0). It meets [the build-plan criteria](07-build-plan.md) and D-62/D-63. The evidence below retains local failures separately from clean CI results. S09/S10 staff UI remains P1-02b work; this service release does not claim the parent Projects milestone complete.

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

## Recorded verification evidence

| Check | Observed result / local limits |
| --- | --- |
| Complete unit/integration run | **2,191 tests in 46 files passed.** Focused counts below overlap this total and are not additive. |
| Project real-PostgreSQL integration | **34 cases passed**, included above. Covers permissions/privacy, accepted inclusion, references/filtering, no-ops, preservation, deletion restrictions, fields-only audit rollback and concurrent edits. A synchronized delete/create race passed with one winner and linkage preserved. |
| Pure metric rules | **46 passed; 100% statements, branches, functions and lines.** Includes injected-time and event/date boundary rules. |
| Project HTTP helper unit checks | **63 passed.** These pure route-helper cases are separate from real fixture-session API coverage. |
| Static checks | Lint, formatting, full typecheck, contrast, RTL and design-token checks passed. |
| Production build | Credential-free production build passed. |
| Capture performance | Local checks **failed: p99 3.7452 ms and 11.5497 ms**. The unchanged **p99 < 1 ms** gate then passed in PR CI at **0.424756 ms** and main CI at **0.24987 ms**. Parser source/gate were unchanged; no cause is assigned to the local misses. |
| Local isolated-auth API run | **22 passed, three timed out and 32 were skipped** in the incomplete local run. Clean PR/main CI each passed all **57**, including six project API cases across en/ar. This is not a clean local 57-case pass claim. |
| Local production browser/API run | Initial run: **49 passed, three phone cases timed out** (two protected-entry sweeps and one delayed-hydration check). All three passed an isolated rerun with unchanged assertions/timeouts. All 52 cases were therefore covered across local runs; CI independently passed a clean 52-case run. |
| PR CI | [Run 43188465712 / job 131081471760](https://github.com/alhawajm/mahamm/actions/runs/43188465712/job/131081471760) succeeded: **2,191 tests / 46 files**, production **52**, auth **57** and gallery **56** — **165 browser/API cases**. |
| Main CI | [Run 43190652793 / job 131088800168](https://github.com/alhawajm/mahamm/actions/runs/43190652793/job/131088800168) succeeded with the same **2,191 tests / 46 files** and **165 browser/API cases**. |
| Deployment / live reads | All three Railway deployments below reported SUCCESS on exact main revision `2343a404e321acb633764cd1ecf47c1d6d6c3bb0`. Live health returned **200**; anonymous project collection GET returned **401**, with no-store and HSTS headers verified. No production write or new restore exercise was performed for this validation. |

| Coverage | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| Combined `src/server/services` | 97.47% | 95.46% | 100% | 98.7% |
| Project service | 97% | 93.28% | 100% | 99.32% |
| Pure project metrics | 100% | 100% | 100% | 100% |

| Railway service | Successful deployment ID |
| --- | --- |
| Web | `664b026b-a92b-4e35-b885-bd8ce8461594` |
| Jobs | `2e3d6f96-e5ee-4f0a-ae32-92c65129d511` |
| Backups | `e0b302bb-37a8-4c8b-b63b-74988bba692c` |

Real database fixtures are synthetic and restricted to an explicit PostgreSQL `_test` database. The auth suite uses fixture sessions only, UUID-scoped task/project cleanup and surviving append-only Activity; it does not use real Microsoft credentials. Parser-resolved `#project` linkage is verified through the task API; full capture UI end-to-end remains P1-03. Board and advanced event countdown/timeline/templates remain P1-09/P3-05. P1-02b is ongoing; no completed Projects staff UI, staff usability study or new visual snapshot result is claimed by this service release.
