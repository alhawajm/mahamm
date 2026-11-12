# P1-01b · Task lifecycle, blocking and review

P1-01b is implemented and locally verified against the [build-plan criteria](07-build-plan.md): the full unit/database run, static gates, credential-free build and local production/auth browser/API checks passed. [P1-01a](p1-01a-validation.md) is published through [PR15](https://github.com/alhawajm/mahamm/pull/15). Both task-service parts are implemented; exact CI/release outcomes and the checked deployed revision belong to the P1-01b task PR handoff. This record establishes backend behavior, with staff UI/views and notification delivery tracked in their later milestones.

## Implemented contract

`src/lib/task-lifecycle.ts` supplies strict command schemas and pure plans using explicit time, with type-only Prisma imports. `src/server/services/task-lifecycle.ts` owns current actor/resource authorization, reviewer lookup, WIP and transactional persistence. The shared transaction/audit helpers preserve the P1-01a Serializable retry boundary. Thin routes at `src/app/api/tasks/[taskId]/{status,block}/route.ts` return the existing validated TaskDto with HTTP 200 and no-store headers. They reuse same-origin JSON and the 64 KiB body boundary.

| Status command | Transition / input |
| --- | --- |
| START | TODO → IN_PROGRESS; optional boolean `startAnyway`, default false |
| PAUSE | IN_PROGRESS → TODO |
| COMPLETE | TODO / IN_PROGRESS → DONE |
| SEND_FOR_REVIEW | IN_PROGRESS → IN_REVIEW; optional `reviewerId`, otherwise requester only when requester ≠ owner |
| APPROVE | IN_REVIEW → DONE |
| RETURN | IN_REVIEW → IN_PROGRESS; nonblank Markdown `comment` |
| DROP | Open → DROPPED; nonblank trimmed `reason` |
| REOPEN | DONE / DROPPED → TODO |

`POST /api/tasks/:taskId/block` takes `{ "action": "BLOCK", "reason": "Synthetic dependency" }` or `{ "action": "UNBLOCK" }`. All schemas reject unknown/mass-assignment fields. Repeated status/flag commands conflict with 409 instead of resetting history. Invalid input is 400; hidden/private and missing task lookups share 404. Successful operations return the updated DTO; errors retain the stable code/message-key shape in both locales.

Ordinary lifecycle authority is owner/requester/creator/management on visible accepted work. Only the selected reviewer approves/returns, including when management otherwise has edit rights. The resolved reviewer must be active and able to read the task; private review never grants non-owner visibility, and self-review is permitted. The sole unaccepted exception is creator/requester DROP cancellation of PENDING/DECLINED work. Reopen never accepts those canceled requests.

First `startedAt` survives pause, review and reopen; START/RETURN initialize it only if absent. Closing sets its completion/drop fields, clears all blocked fields and clears only future Bahrain-calendar planning. It retains today's/past planning even where the UTC date differs. Other open-state commands preserve blocking. Missing/invalid/future blocked-since values conflict on unblock or blocked close; zero elapsed duration is valid.

The service writes task, RETURN Comment and append-only Activity in one transaction. A failed comment/audit write rolls the whole change back. DONE Activity captures owner/date/time and effective UTC deadline so later property edits cannot rewrite completion metrics. BLOCKED/DROPPED Activity retain the business reason after current fields are cleared; task titles/descriptions are not copied. COMMENTED stores the new Comment identifier, with the full Markdown body in Comment. Automatic closing unblock records duration and `byClosing: true`; future planning removal is metadata on the primary event.

## WIP confirmation

START without confirmation checks the owner's ACCEPTED IN_PROGRESS tasks AND `visibleTasksWhere(actor)` against `wip.softLimit` (default three). At/above the limit, WIP_LIMIT/409 returns only a code/message key and writes nothing. `{ "action": "START", "startAnyway": true }` permits the documented soft override after normal permission/state checks. Another person's private work contributes neither a count nor a threshold signal. Invalid configuration fails closed. RETURN does not acquire an extra WIP gate; PAUSE supports the future UI's Pause one flow.

## Recorded local evidence and CI scope

| Check | Recorded result |
| --- | --- |
| Pure lifecycle/input unit run | **256 passed**; the helper has **100% statements, branches, functions and lines**. Includes the full status/acceptance matrix, block states, first start, cleanup, deadline snapshots and invalid clock/since cases. |
| Focused permission/route checks | **344 passed** in the supplied focused run. These focused counts are not summed with overlapping helper/database runs. |
| Real PostgreSQL persistence + lifecycle run | **125 passed: A 48 + B 77**, also included in the complete test run below. The database suite verifies all **12 valid and 28 forbidden command/source-status pairs**, plus RETURN comment/audit rollback, Bahrain-date planning cleanup, private WIP filtering and a competing terminal-command race. Baseline fixture checks remained unchanged. |
| Static quality gates | Lint (including token/RTL guards), formatting, full typecheck and contrast passed. |
| Complete unit/database run | **2,002 cases in 41 files passed**. Focused-run counts above overlap this total and are not additive. |
| Production build | Credential-free production build passed. |
| Local production and isolated-auth browser/API runs | **52/52 production and 51/51 auth passed: 103 total.** Auth includes all six new B HTTP cases across English/Arabic alongside the four existing CRUD cases. Both runs passed without failures or fixes; no snapshots were refreshed. |
| Gallery / full CI browser/API scope | No local gallery rerun for unchanged UI. CI is configured to run 52 production + 51 auth + 56 gallery cases: **159 configured browser/API cases**. Observed CI results belong to the task PR handoff; this row is not a CI pass claim. |
| PR CI, main CI and deployment/health | See the P1-01b task PR handoff for exact commit, observed CI outcomes and deployment/health evidence. |

| Coverage | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| Combined `src/server/services` | 97.89% | 96.87% | 100% | 98.57% |
| Overall | 97.94% | 96.9% | 99.55% | 98.67% |

The focused cases use synthetic owned fixtures in the dedicated `_test` PostgreSQL database and the injected clock, with committed fixtures for real concurrency. Commands and business rules are specified in [`05` §5](05-data-model-and-rules.md) and D-61. Verification follows [development setup](development.md). Application source remained unchanged after the code gates; subsequent CI/release proof belongs in the task PR handoff without requiring another documentation-only release.

No UI, schema migration or dependency is added. Inbox acceptance decisions, task-entry/view UI and notification delivery remain their named milestones. These backend tests do not claim a staff usability round or a complete daily task flow.
