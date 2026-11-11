# Phase 0 · Foundation review

This is the review gate after P0-09. It is ready for review only once its linked checks/artifacts pass; the owner's sign-off is not inferred from automated results. The [build plan](07-build-plan.md) requires: “Mohamed signs off on the kitchen sink in both languages and themes.” Figma D-01/D-02 remain unfinished under the existing D-43 local review path.

## Open the review

- [Component library](http://localhost:3000/dev/components): buttons, fields, chips, status, rows, dates, overlays, feedback and other implemented foundations in their example states.
- [My Day component composition](http://localhost:3000/dev/preview): synthetic sample data and temporary browser-only choices.
- [Latest shell images](../design/review/phase-0/README.md): English/Arabic, light/dark, phone/desktop with the corrected availability status.
- [Prior component composition images](../design/review/p0-06/README.md): all eight visual combinations for the implemented My Day sample.

The local pages need `pnpm dev` running on port3000. Their controls switch the review language/theme; they do not alter the signed-in profile or create real tasks. These routes remain unavailable in production. The hosted app is the authenticated foundation with its real account and navigation, not the sample composition.

## What to review

1. Switch the component library through English/Arabic and light/dark. Read field labels, errors, status labels and button states. Open and close its example overlays, inspect their focus behavior, and check the date picker.
2. Review the My Day sample on phone and desktop. Check reading order, hierarchy, mixed-script text, task-row legibility and whether the screen feels calm.
3. Review the latest shell images. Task entry should clearly look unavailable. Account/preferences/navigation remain the working entry features.
4. Record anything confusing, crowded, difficult to read or awkward in Arabic. Sign-off covers the foundation and current sample components; future task flows still need their own validation.

## Capability map

| Available in the hosted foundation                                                               | Planned feature work                                                                             |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Company sign-in, Welcome, language/theme persistence, responsive navigation and account controls | P1-01 task service, P1-02 projects, P1-03 capture UI, P1-04 Inbox and subsequent product screens |
| Healthy deployment, heartbeat and recoverable encrypted backups                                  | Notification delivery, working search, complete daily/weekly task loops and later reports        |
| P0-09 parser library tested independently                                                        | Connecting that parser to the typing/saving interface in P1-03                                   |

No real task entry is implied by the presence of a navigation slot. The owner explicitly chose to retain milestone order after reporting the unavailable Add task control.

## Evidence ledger

The P0-07 follow-up validates the corrected availability treatment in the eight-way J1 matrix, records fresh My Day shell images, and runs the repository quality gates. Final counts and CI/release identifiers belong in the task PR handoff. The original [P0-06](p0-06-validation.md), [P0-07](p0-07-validation.md) and [P0-09](p0-09-validation.md) records remain historical evidence for their revisions.

Desk research and expert assessment are documented in [UX method](ux-method.md). Staff interviews and realistic capture usability sessions have not been conducted. Automated axe/browser checks establish only the checks they actually perform.

## Owner decisions

- Foundation review: pending explicit owner sign-off.
- P1-01 lifecycle/acceptance/private-task policies: [concrete proposals](p1-01-readiness.md), not adopted defaults.

These are the remaining decisions before beginning the affected Phase1 behavior. No Phase0 pass or full design-track completion is claimed by publishing this review pack.
