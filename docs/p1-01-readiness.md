# P1-01 · Task-service readiness

Read-only contract audit for the next build milestone. This proposal does not implement or approve new task behavior. P0-07/P0-09 foundation work is separate; Phase0 sign-off remains in [the review pack](phase-0-review.md).

## Documented contract

P1-01 covers create/update, lifecycle transitions, blocking, review, drop/reopen, the creator's ten-minute delete window, Activity and `lastActivityAt`. Pure date rules and permission helpers already exist. Task services/API routes do not yet exist.

| Operation        | Existing state/validation rule                                                                                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create           | Self-created is ACCEPTED with end-of-work-week default. Ordinary assignment to someone else is PENDING for every role. Explicit management direct assignment is separate and requires a date (D-40). |
| Start            | TODO → IN_PROGRESS; set `startedAt` on first start.                                                                                                                                                  |
| Done             | TODO/IN_PROGRESS → DONE; set completion time.                                                                                                                                                        |
| Send for review  | IN_PROGRESS → IN_REVIEW; reviewer required, default requester when requester differs from owner.                                                                                                     |
| Approve / return | IN_REVIEW → DONE or IN_PROGRESS; return requires a comment.                                                                                                                                          |
| Drop / reopen    | Any open status → DROPPED with reason; closed → TODO; clear closing state while preserving first-start history.                                                                                      |
| Block / unblock  | Open status only; reason required; unblock clears flag/reason/since and records duration.                                                                                                            |
| Delete           | Creator only within ten minutes. Immutable audit history survives deletion (D-34).                                                                                                                   |
| Every mutation   | Explicit clock, fresh active actor, transaction/concurrency protection, permission/visibility checks and append-only audit. No private task content in logs.                                         |

Sources: `05` §2/§5, `03` S07 and D-34/D-40. Accepted tasks retain their mandatory owner/date invariant. Every task-returning query must combine `visibleTasksWhere(actor)` with further restrictions using AND. Private non-owner lookups return404.

## Policy proposals requiring an owner decision

The original [readiness review](readiness-review.md) already lists review authority as unresolved. Generic `task.edit` rights alone are not a complete lifecycle policy. These are product rules, not formatting or implementation choices.

| Question                                                               | Proposed rule for review                                                                                                                                                                                                        | Why / consequence                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who may change ordinary task state, and who may approve/return review? | Owner, requester, creator and management may perform ordinary transitions on visible tasks. Only the assigned reviewer approves/returns. Management can edit task properties but does not silently substitute for the reviewer. | Uses the documented edit relationships while making review responsibility clear. Reviewer authority needs an explicit permission path even when they are not owner/requester/creator.                                                          |
| Can a request be started before acceptance?                            | Require ACCEPTED before Start, Done, Review or Block. The requester/creator may cancel PENDING/DECLINED through Drop with a reason.                                                                                             | Preserves the receiver's acceptance decision and permits a sender to withdraw work. Exact actor/state behavior is not yet specified.                                                                                                           |
| Can a private task be assigned to someone else?                        | Keep private tasks personal/self-owned. Moving a private task to another owner requires an explicit, separately confirmed privacy decision in a later UI.                                                                       | Owner-only privacy is absolute in the existing spec. The alternative is allowing assignment away while the creator loses subsequent access; that also requires an explicit decision. No self-only restriction is implemented by this proposal. |

These recommendations are an expert interpretation for owner review, not a claim about universal task-tool behavior or an already adopted decision. No automatic public conversion or permission expansion is authorized here.

Once decided, add the rules to `05`, the decisions log, permission actions and service tests before implementing them. Test every operation against status, role, owner/requester/creator/reviewer/unrelated relationships, privacy, inactive users and acceptance states. Include timestamps, audit rollback, deletion-window boundaries and concurrency.
