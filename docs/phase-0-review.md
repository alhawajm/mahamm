# Phase 0 · Foundation review

This is the review record after P0-09. The owner rejected the earlier component-inventory review as crowded. After delivery of the focused My Day revision, the owner instructed continuation into Phase 1 on 12 November 2026 (D-57). **That go-ahead authorizes the next implementation milestone from the simplified foundation.** Separate full visual sign-off is not recorded, and Figma D-01/D-02 remain unfinished under the existing D-43 local review path. Staff usability testing remains future validation.

## Open the review

- [Open the simple My Day preview](http://localhost:3000/dev/preview): two sample tasks, one Add task action and a single-field capture example. Language and theme are tucked under Preview options.
- [Simple preview images](../design/review/simple-preview/README.md): English/Arabic, light/dark, phone/desktop review matrix.
- [Latest shell images](../design/review/phase-0/README.md): English/Arabic, light/dark, phone/desktop with the corrected availability status.

The preview needs `pnpm dev` running on port3000. Adding or completing an example changes only this preview; reloading resets it. No task or profile is saved. The old `/dev/components` link now opens this same preview. Development review routes remain unavailable in production. The hosted app is the authenticated foundation with its real account and navigation.

## What to review

1. Open My Day and see whether today's work and the next action are clear at a glance.
2. Try Add task with a short title, then Undo. This is a sample interaction, not real task saving.
3. Use Preview options to inspect English/Arabic and light/dark, or use the linked phone/desktop images. Record anything confusing, crowded or awkward to read.

Developers retain the full [component state gallery](http://localhost:3000/dev/components?allStates=1) for keyboard, accessibility and component-state checks. Reviewing its button/field inventory is not an owner sign-off requirement. Sign-off covers the foundation direction; future task flows need their own validation.

## Capability map

| Available in the hosted foundation                                                               | Verified implementation / later feature work                                                     |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Company sign-in, Welcome, language/theme persistence, responsive navigation and account controls | P1-03 capture UI, P1-04 Inbox and subsequent product screens |
| Published P1-02a project service/metrics/API through PR17                                          | P1-02b project screens are implemented with automated QA complete; final publication proof is in PR18 |
| Healthy deployment, heartbeat and recoverable encrypted backups                                  | Notification delivery, working search, complete daily/weekly task loops and later reports        |
| P0-09 parser library tested independently                                                        | Connecting that parser to the typing/saving interface in P1-03                                   |

The [P1-01a backend API](p1-01a-validation.md) is published through [PR15](https://github.com/alhawajm/mahamm/pull/15) with passing CI and deployment health for create/read-by-ID/update/delete. [P1-01b lifecycle/block/review commands](p1-01b-validation.md) are implemented and locally verified, with final CI/deployed-revision proof in the task PR handoff. Staff task-entry UI will connect to the API in P1-03. The development preview continues to use browser-only samples.

[P1-02a](p1-02a-validation.md) is complete and published. [P1-02b](p1-02b-validation.md) implements the real Projects UI with automated QA complete: CI2 passed 2,212 unit/integration and 183 browser/API cases, including all 18 Projects journeys. [PR18](https://github.com/alhawajm/mahamm/pull/18) tracks final-head/publication proof; no release is asserted by this checkpoint. Its task rows show accepted work without unfinished capture/detail/status controls. This current-capability update does not add Phase 0 visual sign-off, a completed Figma handoff or a staff usability study.

No real task entry is implied by the presence of a navigation slot. The owner explicitly chose to retain milestone order after reporting the unavailable Add task control.

## Evidence ledger

The P0-06 preview follow-up replaces the crowded review entry with the focused My Day sample and adds regression coverage for its local-only capture, Undo, hidden options and keyboard focus. Check results and CI/release identifiers belong in the task PR handoff. The P0-07 follow-up's shell images and the original [P0-06](p0-06-validation.md), [P0-07](p0-07-validation.md) and [P0-09](p0-09-validation.md) records remain historical evidence for their revisions.

Desk research and expert assessment are documented in [UX method](ux-method.md). Staff interviews and realistic capture usability sessions have not been conducted. Automated axe/browser checks establish only the checks they actually perform.

## Owner decisions

- Foundation continuation: after the crowded review was replaced and delivered, the owner directed Phase 1 work on 12 November (D-57). Further design feedback can refine later screens.
- P1-01 lifecycle, personal-only private tasks and creator/owner-only Make private: explicitly approved in D-54/D-55/D-58. [Both task-service parts are implemented and locally verified](p1-01-readiness.md); observed publication proof belongs to the task PR handoffs.

This review pack records the owner's authorization to proceed and the scoped task-service implementation above. Staff task-loop UI, separate full visual sign-off, full design-track completion and completed staff usability testing remain distinct evidence.
