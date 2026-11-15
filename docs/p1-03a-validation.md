# P1-03a · Capture context, checklist creation and draft contract

This is the foundation for P1-03's real capture interface. It implements the contracts below; the desktop/phone composer and J2 remain P1-03b. Exact commit, CI and publication evidence is maintained in this task's PR handoff. This local checkpoint is dated 15 November 2026 and does not claim a working capture screen or completed parent milestone.

| Acceptance criterion | Observed local evidence |
| --- | --- |
| Minimal authenticated context with fresh role checks | Strict uncached GET `/api/capture/context`; active names/IDs, explicit Bahrain time/holidays and validated Undo seconds. Route and real-Postgres cases cover authentication, current roles, output shape and read-only audit preservation. |
| Authorized workload hints | D-66 allows counts only to self and management. Open accepted due-this-week-or-overdue work is counted once through `visibleTasksWhere`; other viewers receive null counts, and others' private work never contributes. Privacy/acceptance/deadline/weekend boundaries are covered. |
| Atomic ordered checklists | Optional `checklist: string[]` on existing task creation; ordered unchecked children and Task/Activity commit together. Tests cover all roles, invalid input, failed audit rollback, private ownership and Undo cascade with immutable history. TaskDto is unchanged. |
| Literal corrections and explicit choices | Pure adapter retains raw UTF-16 text and selected IDs, suppresses un-parsed groups, preserves Unicode anchors across edits, blocks stale choices and handles defaults/prefill/time rules. Equivalent uniquely resolved aliases and full-name expansions retain the chosen ID; different/ambiguous new references require resolution. Existing parser files are unchanged. |
| Detached submission | Whitelisted validated payloads preserve the authenticated creator boundary, ordinary Inbox assignment, requester/private rules and independent checklist/description snapshots. |
| Full unit/database gate | **2,400 passed in 54 files**, 64.81 s, with all coverage thresholds met. Overall statements 97.91%, branches 96.71%, functions 99.39%, lines 98.80%. |
| Static/build checks | Full lint, formatting, typecheck, design-token/logical-direction guards, all 76 contrast pairs and credential-free production build passed. Fixture sign-in was disabled and credentials/database variables blanked in the build shell only. |

Focused checks also passed: 63 context schema/service/route unit cases, 14 context integration cases, 52 draft cases, 36 submission cases, and the extended task-input/HTTP/checklist integration cases. The full gate above includes these; these counts must not be added to its total.

P1-03 retains unsaved in-memory drafts while the app is open; durable offline replay belongs to P2-06. Ordinary capture to another owner remains PENDING for every role. Notification delivery and staff usability validation remain their named later work. `// TODO(ar-review)`: native review of new capture error wording remains a follow-up.
