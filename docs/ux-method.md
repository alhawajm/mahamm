# Mahamm · UX research and validation

Owner direction, 11 November 2026: continue in milestone order, enrich the planned features, and use a research-based Double Diamond approach for a simple, friendly experience for staff with little technical experience. This method supports the existing product scope and Raedat identity.

## Evidence and its limits

TinyFish desk research screened 44 unique source URLs across five searches and fetched 10 primary-source pages. No paid research run was used. This is research about design practice, combined with an expert assessment of Mahamm. It is not 44 studies, a staff interview round or proof that the product is easy for staff to use.

The owner's report that Add task had no typing input is a real discovery finding. Inspection confirmed an editable-looking read-only desktop field and an empty phone capture sheet. Automated checks had verified those intentional placeholders, but had not established that their purpose was understandable. Staff interviews, observed task sessions and comparative prototype tests have not been conducted.

The owner subsequently rejected the component-inventory review: “why the hell so many buttons and fields. make it simple and easy to use not a button simulator”. This is direct feedback about the review experience. It reopens the definition of a useful review artifact; it is not evidence from a staff usability round.

## A small Double Diamond around each UI milestone

| Stage    | Work                                                                                                                                                                                                       | Reviewable output                                                             |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Discover | Review the staff job, existing feedback and support problems. Observe real tasks with staff when the relevant flow is available. Use targeted primary-source research where it resolves a design question. | Evidence log separating observations, desk research and assumptions.          |
| Define   | State the problem in staff language, identify the primary task and agree the outcome. Keep one main action and the documented privacy/acceptance rules.                                                    | Problem statement, journey, acceptance criteria and open policy decisions.    |
| Develop  | Explore a small number of relevant alternatives, then create the smallest useful prototype using the existing components/tokens. Check both languages, error/empty/loading states and keyboard behavior.   | Alternatives with trade-offs, chosen direction and a working review artifact. |
| Deliver  | Run functional/accessibility checks, inspect the visual matrix and observe representative staff attempting realistic tasks. Fix findings and repeat as needed.                                             | Results, unresolved issues and an explicit scope/readiness decision.          |

This is iterative: later feedback can reopen the problem definition. The process follows the [Design Council Double Diamond](https://www.designcouncil.org.uk/resources/the-double-diamond/) and [Framework for Innovation](https://www.designcouncil.org.uk/resources/framework-for-innovation/). It does not add a separate research phase before every small edit.

## Design decisions and testable criteria

| Principle and primary source                                                                                                                                           | Application to Mahamm                                                                                                                                                                                | Check                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Visible state, recognition, user control and focused information: [NNG heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/)                         | Users should see what is available and what happened. Keep visible navigation labels and one leading action. Preserve drafts and provide the specified Retry/Undo paths when capture is implemented. | Trace each action to a visible outcome; test recovery and focus as well as successful save.                                     |
| Disabled controls can confuse: [GOV.UK Button](https://design-system.service.gov.uk/components/button/)                                                                | An unfinished capture affordance becomes a plain, readable availability status.                                                                                                                      | No read-only textbox, fake Add button or empty capture form. Availability is visible in either locale without opening a dialog. |
| Persistent labels and instructions: [W3C labels](https://www.w3.org/WAI/tutorials/forms/labels/), [instructions](https://www.w3.org/WAI/tutorials/forms/instructions/) | Future capture has a clear label and short example; necessary help remains after typing. Basic capture does not require learning token syntax.                                                       | Labels are associated with controls; examples do not replace labels. Test a simple title before advanced fields.                |
| Useful correction: [GOV.UK error messages](https://design-system.service.gov.uk/components/error-message/)                                                             | Distinguish invalid input from a service failure. Explain the remedy, retain the draft and offer Retry where appropriate.                                                                            | Failed save keeps the user's work. Field errors identify the field and correction.                                              |
| Keyboard access: [W3C guidance](https://www.w3.org/WAI/WCAG22/Understanding/keyboard-accessible.html)                                                                  | All available controls work with keyboard; focus goes to a useful destination after navigation or closing overlays.                                                                                  | Tab/arrow/Enter/Escape checks, focus restoration and no trap. Unavailable capture does not take focus.                          |
| Native direction and mixed text: [W3C text direction](https://www.w3.org/International/questions/qa-html-dir)                                                          | Keep logical layouts, correct directional icons and `dir="auto"` for user content.                                                                                                                   | English/Arabic × light/dark × phone/desktop, including long mixed-script names and dates.                                       |
| Observe realistic work: [GOV.UK moderated usability testing](https://www.gov.uk/service-manual/user-research/using-moderated-usability-testing)                        | Test task outcomes with Arabic-first and English-first staff, including less digitally confident people, when the real flow exists.                                                                  | Record completion, help needed, misunderstanding, recovery and elapsed task time. Automated checks remain separate evidence.    |

## Current discovery → definition → development → delivery

**Problem:** an unavailable feature looked ready for typing. The owner reasonably interpreted the inert control as broken.

**Defined outcome:** before trying to type, a reviewer can see that task entry is coming soon. Navigation remains usable, and no draft is accepted or represented as saved.

**Alternatives considered:** (A) keep the read-only field with helper text; (B) gray out an Add task button; (C) show plain availability text. The existing report weighs against A. GOV.UK's warning about disabled controls makes B a weak default. C is the selected expert recommendation: it communicates state without resembling a form or a usable button. This is not a comparative staff-test result.

**Implementation:** desktop has plain task-entry status; the phone center slot has neutral Add task/Soon wording and full accessible wording. The empty capture sheet and its inactive shortcut are removed. Completing Welcome focuses My Day content. The raised orange capture action returns when P1-03 implements working capture.

**Delivery evidence:** the J1 matrix covers availability, absence of a capture textbox/button, keyboard focus, no unintended writes, responsive layout and axe. Latest visual artifacts and the component-review gate are in [Phase 0 review](phase-0-review.md). Passing automation and expert inspection do not replace the owner's sign-off or staff usability testing.

### P0-06 review correction

**Problem and outcome:** a large developer component inventory obscured the simple staff experience the owner wanted to assess. The revised review should make today's work and its next action clear without presenting a screen of controls.

**Chosen direction:** open one My Day composition with two example tasks and one Add task action. The capture example starts with one title field. Language/theme choices are available under Preview options, and the full component-state gallery requires an explicit developer URL. A shorter gallery would still ask the owner to assess isolated controls, so the review now uses the staff task as its unit. This choice applies the existing focus and progressive-disclosure principles; it has not been compared with alternatives in staff testing.

**Validation boundary:** browser checks cover the single-field interaction, local-only changes and Undo, focus, temporary settings, accessibility and the eight-way visual matrix. [Simple preview images](../design/review/simple-preview/README.md) document the artifact; final check results belong in the task handoff. The sample is clearly labelled and resets on reload. It does not implement task persistence or establish that staff can use the eventual capture flow without assistance. The earlier review was rejected; foundation sign-off is still pending.

### P1-02b Projects · bounded Double Diamond

**Discover / define:** use the documented find-project/see-work jobs and the owner's earlier rejection of crowded controls. The design problem is to make real project work easy to scan without requiring staff to learn a control inventory. This is existing owner feedback plus expert assessment; no new staff interview or observed-task study has occurred.

**Develop:** compare repeated project cards with quiet rows, and permanent filter fields with one progressive Filters sheet. Choose rows, compact accurate progress/health and contextual actions; start project creation with its name and reveal optional details. Use a static accepted-task list until the capture/detail/lifecycle UI milestones can supply working interactions. The proposal and scope boundaries are in [Projects readiness](p1-02-readiness.md) and D-64; no new permission or screen was added.

**Automated delivery evidence:** successful CI2 on exact `f14fa669a624f11548a3afe928f9f89bbe3dd48c` passed **2,212 unit/integration tests / 48 files** and **183 browser/API cases**: production 52, auth 75 and gallery 56. Auth includes all 18 Projects journeys, both reconnect cases and the eight English/Arabic × light/dark × phone/desktop layout/axe combinations. The 12 cache and nine count-copy regressions cover scoped rollback and Arabic's six plural forms/Western digits. P1-02b implementation and automated QA are complete; final-head/publication evidence is tracked in [PR18](https://github.com/alhawajm/mahamm/pull/18).

**Findings and evidence limits:** initial failed runs led to specific back-link selection, a sequential missing-page check, observable offline state, contextual Retry, creation's refresh race, immediate failed-form feedback, empty-heading order, localized dates, priority colors and missing-owner labeling. Opening/closing Filters before offline events fixed both CI reconnect cases by requiring an observed working interaction; SSR-before-effects timing remains a bounded hypothesis without instrumentation proving the underlying cause. Local full-run timeouts, the unchanged 3/3 integration rerun, an interrupted 18-case attempt and a reconnect attempt that never passed setup are preserved in [the validation record](p1-02b-validation.md). A supplementary Arabic local run passed three cases and failed the unchanged five-second phone-light navigation assertion; that same case passed CI1 and CI2. Seven fresh screenshots were captured, with the phone-light work image missing. These results are not represented as a clean full local run.

**Expert inspection:** four selected artifacts were reviewed: English light desktop and phone, Arabic light desktop and Arabic dark phone. Calm rows, branding, RTL, dates and wrapping were checked. This is selected expert inspection rather than manual approval of every configuration or observed staff usability.

`// TODO(ar-review)`: review Arabic health/count wording and project form/recovery copy with a native speaker. The automated grammar cases do not replace native review. A complete Figma handoff, staff usability study and evidence that staff can perform these tasks unaided are not claimed.

### P1-03 Capture · definition and adopted composition

The job is to record spoken work in seconds, without requiring staff to understand token syntax. Existing owner feedback rejects a crowded inventory of fields, while J2 requires reversible inference and fast correction. Prefer one labeled input, populated chips and one More details disclosure over a permanently expanded task form. Reuse the established phone center plus and desktop capture area, with one shared draft; the existing developer preview remains disposable sample behavior and does not establish real saving.

[Capture readiness](p1-03-readiness.md) records the interaction states, keyboard/RTL requirements and adopted phase boundaries. The owner selected self-plus-management workload counts (D-66); the service counts visible open ACCEPTED work due this week or overdue once, excluding others' private tasks. D-67 splits contracts/context/checklist/pure state (P1-03a) from composer/J2 integration (P1-03b), one ID/PR at a time. The owner's prior milestone order keeps queued replay in P2-06; P1-03 retains drafts and blocks offline saving honestly. S04's checklist is included through atomic creation on the existing schema. Requested by records routing; receipt/channel delivery is not claimed before later notification milestones. No passing checks, new staff study or completed Figma design is claimed by this preparation entry.

### P1-03b Capture · implementation and validation

The implemented composer follows the one-input/progressive-details direction, with the established center-plus phone entry. Deterministic chips and explicit choices reveal inferred fields; optional requester/description/checklist/private controls stay collapsed. Failed submissions remain recoverable without replacing newer typing, and Retry/discard appear only for failed attempts. The phone sheet stays open after saving; Undo remains reachable inside its modal surface. D-66's authorized counts and D-67's honest offline boundary remain intact.

Targeted desk research read **two primary pages** and screened **20 unique URL search snippets**, not 20 studied pages or studies. The [W3C manual-selection combobox example](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-autocomplete-list/) supports retaining input focus and requiring deliberate option selection. [TanStack's optimistic-update guidance](https://tanstack.com/query/latest/docs/framework/react/guides/optimistic-updates) informs snapshot rollback and server reconciliation. These sources guide implementation; they do not establish that Raedat staff can use it unaided.

[P1-03b validation](p1-03b-validation.md) records the observed 2,420-test/55-file checkpoint and passing static/contrast evidence, while explicitly leaving final FIFO integration/type/browser/build/CI checks pending. The first core matrix passed all four phone locale/theme combinations and failed all four desktop cases with a background context request error after teardown; its cause is not yet established as a UI assertion defect. The repeat/full 24-case run, including 16 focused journeys, remains pending. No clean complete runtime matrix, completed selected visual review, native Arabic approval, staff study or full Figma completion is claimed at this checkpoint. P1-03a is merged through PR22; the parent still requires B's verified handoff.

### P1-04 Inbox

Staff need to decide what to do with a request and see what happened to requests they sent. The two Inbox tabs give those jobs a stable home. Each incoming card leads with Accept and a suggested date. Decline offers a short list of reasons, with a required note for Other. Merge and Ask sit in the More menu, while replies stay with the request.

The two panels share an already loaded dataset, so arrow-key focus can activate each tab immediately. The More menu uses a menu button with keyboard activation and focus return. The date and decline sheets reuse the app's existing controls. [W3C tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) · [W3C menu button pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/)

The first review follows J3 with separate receiver and requester sessions in English and Arabic. Staff observation and native Arabic review are separate follow-ups.

### P1-05 My Day

My Day answers what needs attention first. Review and Overdue appear before today's task list. Work in progress rises to the top of Today. Upcoming shows tasks you can start ahead of their deadlines, followed by Waiting on others and Done today.

Letter shortcuts work when the task list has focus. Swipe actions also have tap controls in each row or its menu. These choices follow the guidance on character key shortcuts and pointer gestures. [W3C character key shortcuts](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html) · [W3C pointer gestures](https://www.w3.org/WAI/WCAG22/Understanding/pointer-gestures.html)

### P1-06 Task Detail

J5 and J6 ask people to update a task and leave a clear next step for someone else. Keep the current status and next action at the top, then disclose occasional actions through the menu. Put comments near their composer and give routine system events less visual weight. On desktop open from the task list into a panel, then return focus to that task when closing. Direct task links open the full task view. [W3C dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) · [Next.js intercepting routes](https://nextjs.org/docs/app/api-reference/file-conventions/intercepting-routes)

Checklist order can be changed by drag, keyboard, or tap using the reorder controls. The bilingual journey checks cover adding a comment, finding its mention choices, and completing the approval or return path. [W3C dragging movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html)

### P1-07 Plan Your Day

One morning prompt opens a two-step sheet. The first step keeps the original deadline visible and reveals less common decisions in a menu. The second shows the selected work and a chance to go back before saving. The same date picker, Capture form and task labels carry over from My Day. [W3C multi-page form guidance](https://www.w3.org/WAI/tutorials/forms/multi-page/) · [W3C review before commit](https://www.w3.org/WAI/WCAG22/Techniques/general/G98.html)

Daily suggestions give staff a short list to choose from. Planning work for a day and changing the deadline are distinct actions. Preserve the original date when a person chooses Today and keep the completion forecast advisory. [Microsoft To Do suggestions](https://support.microsoft.com/en-us/todo/my-day-and-suggestions) · [Things planning and deadlines](https://culturedcode.com/things/support/articles/2803579/)

## Staff validation protocol for the relevant milestones

Use synthetic tasks and outcome-based instructions. Begin with a small round including an Arabic-first and an English-first colleague and people with little digital confidence. Observe without telling them which control to click; record assistance separately. Keep observations about the interface and aggregate task outcomes.

| Milestone          | Example staff task                                                                          | Existing product target / observation                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| P1-03 capture      | “Record a request to prepare a report for Thursday. Then record a request for a colleague.” | At most three interactions plus typing; under ten seconds. Can they understand owner/date defaults and the Inbox outcome? |
| P1-03 recovery     | Retry a failed save, correct an ambiguous person and undo an accidental addition.           | No lost draft, silent reassignment or false success. Record whether they recover without help.                            |
| P1-04 Inbox        | Accept one request with a date; decline another with a reason.                              | At most two taps for basic triage, with a clear outcome.                                                                  |
| P1-05/P1-07 My Day | Find today's work and make a small daily plan.                                              | The next action is understandable at a glance; the documented planning flow targets sixty seconds.                        |

These are planned protocols, not completed results. Record actual participants only when they take part; use anonymous research notes in the repository. Native Arabic wording review remains part of staff validation. Do not add employee activity monitoring or productivity rankings to the product.

## Finding ledger

| Finding                                               | Evidence                                                                     | Action / boundary                                                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| U-01: capture looked editable while unavailable       | Owner report + source inspection + existing P0-07 screenshots                | P0-07 follow-up replaces it with explicit status; regression checked in eight UI combinations.        |
| U-02: component samples can be mistaken for real work | Expert assessment of the separate preview/gallery and live route foundations | Review pack labels samples and lists working/unfinished capabilities; production gallery remains 404. |
| U-03: keyboard focus should lead to useful content    | Expert assessment of Welcome focusing the read-only control                  | Entry now focuses main content; full keyboard regression remains required.                            |
| U-04: lifecycle authority was incomplete in the spec | Existing readiness question + P1-01 contract audit + explicit owner response | [Policies](p1-01-readiness.md) approved in D-54/D-55; implementation remains P1-01.                    |
| U-05: the review presented too many controls         | Owner's direct rejection of the component-inventory review on 11 November 2026 | P0-06 follow-up makes one staff-facing preview the review entry and keeps full-state checks developer-owned. |

Future UI milestones should append observed findings and decisions here, with dates and links to their validation. Avoid collecting decorative research or broadening the agreed feature scope.
