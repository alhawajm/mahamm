# Mahamm · UX research and validation

Owner direction, 11 November 2026: continue in milestone order, enrich the planned features, and use a research-based Double Diamond approach for a simple, friendly experience for staff with little technical experience. This method supports the existing product scope and Raedat identity.

## Evidence and its limits

TinyFish desk research screened 44 unique source URLs across five searches and fetched 10 primary-source pages. No paid research run was used. This is research about design practice, combined with an expert assessment of Mahamm. It is not 44 studies, a staff interview round or proof that the product is easy for staff to use.

The owner's report that Add task had no typing input is a real discovery finding. Inspection confirmed an editable-looking read-only desktop field and an empty phone capture sheet. Automated checks had verified those intentional placeholders, but had not established that their purpose was understandable. Staff interviews, observed task sessions and comparative prototype tests have not been conducted.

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
| U-04: lifecycle authority is incomplete in the spec   | Existing readiness question + P1-01 contract audit                           | [Proposed rules](p1-01-readiness.md) require an owner decision before implementing those policies.    |

Future UI milestones should append observed findings and decisions here, with dates and links to their validation. Avoid collecting decorative research or broadening the agreed feature scope.
