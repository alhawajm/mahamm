# P1-01a · Task persistence, permissions and audit

P1-01a implements the persistence part of the [task-service milestone](07-build-plan.md): create, read by ID, property updates and creator-window deletion. Implementation, local/CI verification and publication are complete through [PR15](https://github.com/alhawajm/mahamm/pull/15). Recorded results and their scope are below. [P1-01b lifecycle, blocking and review](p1-01b-validation.md) is also implemented and locally verified; exact CI/release proof is maintained in each task PR handoff.

## Implementation and API contract

| Layer | Files / responsibility |
| --- | --- |
| Input and output | `src/lib/tasks.ts`: strict Zod create/update schemas and a fixed task DTO. `src/lib/time.ts` converts validated calendar dates to/from UTC storage surrogates. |
| Authorization | `src/server/auth/permissions.ts`: edit, direct owner change, privacy change and creator deletion permissions; `visibleTasksWhere(actor)` protects task lookup. |
| Transaction / rules | `src/server/services/task-transaction.ts` and `tasks.ts`: fresh database actor, business validation, persistence, append-only audit and stable error codes. |
| HTTP | `src/server/http/task-route.ts`, `src/app/api/tasks/route.ts`, `src/app/api/tasks/[taskId]/route.ts`: bounded JSON, same-origin mutation checks, authenticated actor, validated DTO and uncached responses. |

| Request | Result |
| --- | --- |
| `POST /api/tasks` | Create; returns the task DTO with HTTP 201. |
| `GET /api/tasks/:taskId` | Read one visible task; returns the DTO with HTTP 200. |
| `PATCH /api/tasks/:taskId` | Apply a nonempty property patch; returns the DTO with HTTP 200. |
| `DELETE /api/tasks/:taskId` | Creator-window deletion; returns `{ "id": "…" }` with HTTP 200. |

There is no collection `GET /api/tasks`. View/list queries remain with their screen milestones. DTO instants are UTC ISO strings and date columns are `YYYY-MM-DD` strings; `searchText` and other internal model fields are excluded. Responses use `Cache-Control: no-store`.

Create requires a nonblank title. Editable properties are title, description, owner, requester, project, due date/time, priority and privacy. `assignDirectly` is create-only. Creator, acceptance, status and audit timestamps come from the server. Unknown keys and invalid dates/times are rejected; explicitly undefined update fields are removed, and an all-undefined/empty patch is invalid. POST/PATCH require JSON within **64 KiB**, measured from actual bytes as well as declared length. Mutation Origin must match the configured application origin; cross-site mutations are denied.

Self-created work is ACCEPTED and defaults to `endOfWorkWeek(today)` when no date is supplied. Ordinary assignment is PENDING for every role. Explicit management direct assignment of non-private work requires a due date and becomes ACCEPTED (D-40). Accepted work always retains an owner and date; a due time requires a date after defaults. Newly selected owners/requesters must be active, and newly selected projects must be ACTIVE. Explicit Friday/Saturday or holiday dates are not silently shifted.

Private tasks remain owner-only for every role. Creating one for another owner and reassigning a currently private task are forbidden (D-55). Make private requires the stored task's creator and current owner to be the actor (D-58); management or assigned ownership alone is insufficient. An owner may explicitly make a private task public. Hidden and nonexistent task lookups both return NOT_FOUND/404.

## Consistency and audit

Each operation re-reads the actor's active state and role inside its transaction. Task lookup combines the actor's visibility filter with the requested ID using AND. Mutations and Activity inserts share a **Serializable** transaction. P2034 retries rerun the whole transaction, including actor/resource authorization, with at most three total attempts. Conflicts return a stable CONFLICT code; unexpected database diagnostics are reduced to UNAVAILABLE without exposing task content.

Meaningful updates set `updatedAt` and `lastActivityAt` from the injected clock and maintain normalized `searchText`. A no-op returns the unchanged task without new timestamps or audit rows. Audit uses CREATED, DUE_CHANGED, OWNER_CHANGED, PRIVACY_CHANGED and UPDATED as applicable; UPDATED records changed property names. DELETED records creator-window deletion. Audit data excludes raw task titles/descriptions, and historical Activity rows and identifiers survive deletion (D-34/D-60).

Deletion reads `delete.creatorWindowMinutes`, using ten minutes when no setting value is supplied. The duration must be nonnegative and yield safe integer milliseconds. Eligibility requires a visible task created by the actor and `0 <= age < window`; exactly ten minutes is outside the default window. Task deletion and the appended DELETED event commit together.

Errors use `{ "error": { "code": "…", "messageKey": "TaskErrors.…" } }`: validation 400, unauthenticated 401, forbidden 403, hidden/not found 404, conflict 409 and unavailable 503. Oversized JSON returns 413 and unsupported media type 415, both with INVALID_INPUT. Both locale message files supply the error keys.

## Reproduce validation

Use the dedicated PostgreSQL database whose name ends in `_test`, as described in [development setup](development.md). Fixture suites never fall back to the application database. Keep fixture-owning suites sequential and stop other Next servers before production build/browser checks.

```sh
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm e2e
pnpm e2e:auth
pnpm e2e:gallery
```

The focused test files are `tests/unit/{task-input,task-transaction,task-route,permissions,time}.test.ts`, `tests/integration/task-persistence.test.ts` and `tests/auth/task-persistence.spec.ts`. The integration clock is Wednesday 28 October 2026, 10:00 Asia/Bahrain. The following are synthetic local-fixture request bodies; use the created fixture ID for the later requests and let the test session supply its actor. No password, bearer token or session cookie belongs in these examples.

```json
{ "title": "Prepare the synthetic agenda" }
```

POST should produce an actor-owned ACCEPTED task due `2026-10-29` at that fixed clock. PATCH the created ID with:

```json
{ "description": "Synthetic validation note", "priority": "HIGH" }
```

Then verify that `{ "isPrivate": true }` is allowed only for its creator/current owner, another actor receives the same 404 as an unknown ID, and `{ "status": "DONE" }` is rejected by the property-patch schema. Deletion tests should compare 9:59.999 with 10:00 and preserve the original Activity IDs. Committed-fixture concurrency tests must prove same-clock updates and audit consistency; rollback tests must leave neither a task change nor partial audit.

## Evidence and remaining checks

| Gate | Recorded result |
| --- | --- |
| Lint, formatting, typecheck, token/RTL/contrast | Passed locally; lint includes the token and RTL guards. |
| Unit and real-PostgreSQL integration tests | Full run: **1,580 cases in 38 files passed**. A focused real-PostgreSQL run also passed **48 task-persistence cases**, including barrier-controlled concurrency and audit-failure rollback. These are overlapping runs, not additive test totals. |
| Production build | Credential-free production build passed locally. |
| Local production and isolated-auth browser/API checks | **52/52 production and 45/45 isolated-auth cases passed: 97 total.** The auth run includes four new tests against the real task API. |
| Gallery browser regression | It was not rerun locally for this backend-only change with unchanged UI. Both CI runs completed the 56 gallery cases as part of **153 passing browser/API cases**. |
| PR CI and main CI | [PR CI 43168327144](https://github.com/alhawajm/mahamm/actions/runs/43168327144) and [main CI 43169790520](https://github.com/alhawajm/mahamm/actions/runs/43169790520) passed, each with **1,580 unit/integration and 153 browser/API cases**. |
| Published revision / health | [PR15 handoff](https://github.com/alhawajm/mahamm/pull/15) records all three native Railway services SUCCESS at `7a95dff07261858ea5e1ea1bd5bf8cfd48377712`. Production health returned HTTP 200/status=ok, no-store and HSTS; anonymous Task GET returned 401. |

| Coverage | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| Combined `src/server/services` | 98.33% | 97.17% | 100% | 99.37% |
| Overall | 97.83% | 96.67% | 99.5% | 98.7% |

The completed concurrency and rollback checks establish the tested database outcomes under the injected clock. Local browser/API checks cover existing entry/navigation and the real task endpoints. A test-only JSON import-attribute correction was made before browser execution; the runs passed without runtime application failures. Application source did not change after the successful code gates. No UI changes or new visual snapshots are included. These checks do not establish a new task-entry UI journey or P1-01b lifecycle completion. Final CI and deployed-revision evidence is recorded in the [PR15 handoff](https://github.com/alhawajm/mahamm/pull/15).

No schema migration or dependency is added. Inbox decisions, view queries, capture/task-entry UI and notification delivery remain their named milestones. This subtask does not claim P1-01b completion, a complete staff task loop or staff usability testing.
