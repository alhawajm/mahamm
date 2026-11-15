# P1-03b · Real capture composer and J2

The desktop/phone capture UI implements [P1-03b's acceptance criteria](07-build-plan.md). [P1-03a](p1-03a-validation.md) merged through [PR22](https://github.com/alhawajm/mahamm/pull/22) at `b641ca96`; the parent P1-03 requires both parts. This document records development checkpoints. [PR23](https://github.com/alhawajm/mahamm/pull/23) owns the latest exact-head CI and publication handoff; pending checkpoint rows below do not substitute for its completed gates.

## Acceptance map

| S04 / J2 requirement | Implemented behavior / evidence still required |
| --- | --- |
| Fast, simple entry | One labeled input and Add; populated reversible chips; one collapsed More details section. Desktop is visible at 640px+, phone uses the 56px orange center-plus Sheet. Project entry sets explicit project scope. Confirm the at-most-three-interactions-plus-typing journey in both locales. |
| Manual autocomplete and correction | `@`/`#` listbox keeps DOM focus in the input. No automatic first highlight; arrows/mouse establish selection and Enter chooses only a highlighted option. Escape dismisses suggestions before the sheet; IME Enter does not save. Ambiguous choices use an explicit picker and retain IDs; literal chip removal uses the P1-03a adapter. Final keyboard/ambiguity/caret proof is pending. |
| Ordinary ownership and details | Self-work is accepted; ordinary capture for another owner remains PENDING for every role under D-40. Requested by, description, ordered checklist and personal-only private state use the existing validated API. No extra direct-assignment control is added. Verify persisted detail/private/requester cases through real fixture sessions. |
| Authorized workload | D-66 permits numeric hints only for self/management, with due-this-week OR overdue open accepted work counted once. Null hints are not rendered as zero; others' private work never contributes. Server rules remain authoritative; confirm the UI never exposes unauthorized hints. |
| Optimistic save / recovery | Capture updates actor-scoped project caches and reconciles with the server ID. Inputs stay editable; later draft B is not overwritten by attempt A's response. Failed immutable snapshots remain in a FIFO recovery queue with persistent Retry and explicit error-only Discard unsaved attempt; both preserve current typing. Browser fault/retry/discard proof is pending. |
| Undo and focus | Pending Undo waits for the created ID; confirmed Undo removes that task, preserving history. Unconfirmed transport failure does not claim a known saved/deleted state; missing/inaccessible tasks are not restored as ghosts. Shared toast content moves inside an open Sheet for focus/pointer accessibility. Save/refocus does not steal focus from an unrelated control. Verify normal, before-ack and failed-Undo cases. |
| Honest phase boundaries | Offline saving is blocked and drafts remain available in the open app; queued replay is P2-06 (D-67). Recording requester/Inbox routing does not claim a delivered receipt, email or push. No completed staff research, native copy approval or Figma handoff is implied. |

The visual layer is `src/features/capture/composer.tsx` and its token/logical CSS. `provider.tsx` owns shared drafts, context, immutable attempts and save/Undo lifecycle; `cache.ts` owns optimistic project reconciliation. Existing shell/project entry, shared overlays and Capture translations connect that composition. No new component library, schema or product permission is introduced by B.

## Observed checkpoints

| Check | Recorded result / remaining work |
| --- | --- |
| Full unit/integration checkpoint | **2,420 passed in 55 files, 135.77 s**, with all coverage thresholds met. This checkpoint preceded the final FIFO/provider integration edits; it is not a claim that later edits were already covered by a new full run. |
| Contrast / tokens / direction | All **76 contrast pairs**, semantic-token and logical-direction guards passed at the root checkpoint. Composer scoped ESLint and formatting passed. Final full static gates remain to be recorded. |
| Typecheck | Full typecheck passed before the final FIFO integration changes. Final post-change typecheck is running; no result is recorded yet. |
| First core runtime matrix | **4 passed / 4 failed in 4.4 minutes.** All four phone locale/theme combinations passed axe, Save, Undo and focus. All four desktop cases failed with a background context `route.fetch` error after test teardown; the failure is not yet established as a UI assertion defect. Teardown/error handling is being corrected before another run. This is not a clean eight-way pass. |
| Recovery iterations | A combined 43-case selection stopped at an obsolete direct-child navigation assertion (1 failed, 42 unrun); its correction verifies five actual slots and the third slot's enabled capture trigger. The next J2 selection passed 11, failed context reload/focus, and left 12 unrun. After restoring input focus on Reload choices, a two-case repeat passed English but timed out waiting for Arabic's reconnect response. An explicit lookup refresh after reconnect then passed **both locales (2/2, 2.3 minutes)**. These are bounded checkpoints, not a complete J2 run. |
| Focused / repeat runtime journeys | The full 24-case run is pending after the first-run diagnosis, including the 16 focused bilingual journeys. Configured coverage is not passing evidence. |
| Production build / broader regression | Pending B's final observed results. Earlier A/build evidence is not substituted for this head. |
| Visual / copy review | Two English light artifacts (375/1440) were inspected; a project action inherited icon-only width and was corrected to fit its label. Fresh post-fix/Arabic inspection remains pending at this checkpoint. `// TODO(ar-review)`: native review of Capture requester, load, ambiguity and recovery wording remains a follow-up. |
| CI / B PR / publication | [PR23](https://github.com/alhawajm/mahamm/pull/23) records final-head gates and release evidence. The first CI head passed static, unit, parser performance, production build and smoke stages; final completion requires the exact release head and remaining browser gates, not that earlier checkpoint. |

The runtime plan uses synthetic owned fixtures and fixture-only sign-in, covering self/project capture, accepted-vs-request routing, reversible tokens, details/privacy, context failure, offline draft retention, pending edits, duplicate submits and Undo/recovery. No production writes or real staff usability findings are asserted by this record.

The design rationale and primary sources are recorded in [the UX method](ux-method.md). Native Arabic review, physical-device/assistive-technology checks and observed staff task sessions remain distinct from automated browser evidence.
