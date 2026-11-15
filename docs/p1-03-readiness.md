# P1-03 · Capture readiness

Preparation record, 15 November 2026. D-67 adopts **P1-03a contracts/context/checklist/pure state**, then **P1-03b real desktop/phone capture and J2**, one task ID/PR at a time. P1-03a is merged in [PR22](https://github.com/alhawajm/mahamm/pull/22); P1-03b is the current implementation unit and the parent P1-03 requires both parts. Acceptance is J2 in English/Arabic: open → saved in at most three interactions plus typing; chip fields match the parser; Undo removes the created task; project entry pre-fills the project and the saved self-owned task appears in that project's accepted work. This records the adopted approach; implementation evidence belongs in each part's validation record and does not establish staff approval.

## Smallest useful composition

- **Desktop/tablet:** replace the shell's availability status with one labeled text input and Add. Keep the ordinary title-only path usable without learning `@`/`#` syntax. Show only populated inferred chips below it; one More details disclosure contains Requested by, Description, Checklist and Private. Let the capture action lead without adding a second competing purple action to the active surface.
- **Phone:** replace the existing center navigation status with the documented 56px orange plus/black content, opening the same composer in the existing Sheet. Keep the five-slot center placement established by navigation and component rules; J2's older floating bottom-end description does not introduce a second capture trigger.
- **After save:** keep the sheet open and input focus ready for the next task, per J2. The developer DailyExample closes after adding and stores browser-only samples; use its field/layout pattern, not its persistence or completion behavior. Its sample labels and claims remain separate from live capture.
- **Project context:** the project action opens capture with the selected active project represented explicitly. Keep its ID association rather than silently picking a text-name match when names are ambiguous. Self-capture is the project-list end-to-end case; requests to other owners remain PENDING and do not appear in accepted project work until accepted.

## Adopted milestone boundaries

**Offline (D-67):** the owner's existing instruction to retain milestone order makes P2-06 the delivery point for the IndexedDB capture queue/replay. P1-03 retains an unsaved draft while the composer/app remains open and blocks offline submission with an honest reconnect message. It must not say Saved, Queued or Will sync. Closing/reopening the composer must not discard the draft; persistence across application/browser restart is not promised by this phase. This explicitly scopes J2/universal-state queue wording without reopening milestone order.

**Checklist:** include the S04 detail control. Extend the existing strict task-create input with optional `checklist: string[]` and create ChecklistItem rows in supplied order using fixed-rank sort keys, atomically with Task and append-only Activity. The response remains the existing TaskDto. No new library, screen, columns or schema is required. Blank/invalid item input must be surfaced without saving a partial task/checklist. Later full task-detail editing/reordering remains P1-06.

**Requested by / receipts:** preserve the selected active requester on the saved task and distinguish self-work from an Inbox request in feedback. Notification delivery remains its later implementation: routing a request or recording the requester does not prove an email, push or receipt has been delivered.

**Privacy:** D-55 personal-only private tasks remain authoritative; selecting Private cannot silently reassign someone else's task to the actor or publish it to permit assignment. Resolve the incompatible choice explicitly. D-51 competing/unknown people/projects require a real selection; D-52 uses the highest priority present. These approved policies are not reopened here.

**Assignment:** ordinary capture to another owner stays PENDING for every role under D-40. The existing management direct-assignment API does not authorize adding an extra capture control absent from S04.

**Workload hint (D-66):** the owner selected numeric counts for **self plus management only** (manager/executive/admin), preserving D-09. Count the union of open ACCEPTED tasks due in the current Bahrain work week or effectively overdue, once per task, AND `visibleTasksWhere(actor)`. Other people's private work never contributes, including for management. Unauthorized counts are absent/unavailable rather than zero; choosing a person remains possible without showing their load. The service enforces this visibility, not the client.

## Interaction and recovery contract

| State / action | Required behavior |
| --- | --- |
| Empty / plain title | Persistent label plus a short local-language example; no compulsory property grid. Empty/whitespace submit focuses the field and explains the correction. Rotating examples must not disrupt typing or replace the label. |
| Parsing | Keep the original mixed-script line and stable caret. The pure parser receives explicit identity/business time, active lookup context and holidays. Display defaults honestly without inventing source tokens. |
| Chips / correction | Use actual UTF-16 source spans. Removing a guessed date/person/project interpretation must restore literal title meaning or the documented explicit choice; the next parse must not recreate the removed chip automatically. Preserve URLs and ordinary words. |
| `@` / `#` suggestions | Keep focus in the capture field, with an attached accessible listbox, active option and arrow/Enter selection. Enter chooses an open suggestion before it can submit. Escape closes suggestions before dismissing the Sheet. Unresolved candidates block save and expose the relevant picker. |
| More details | Reveal only the documented controls. Requested by uses an active-person picker, Description a labeled Textarea, Checklist a small text-item list and Private an explicit checkbox. Preserve values while correcting another field or retrying. |
| Saving / failure | Submit an immutable snapshot and use the existing TanStack optimistic/rollback pattern. Keep a visible pending outcome; confirmed success and Undo use the acknowledged server ID. Do not overwrite newer typing when a response or failed snapshot arrives. Failed input stays recoverable with localized inline feedback and a contextual retry. Avoid automatic POST retries or duplicate submissions. |
| Success / Undo | Show a real saved/requested outcome, keep the composer open and refocus the input. Undo is the five-second toast action and removes the task through the authorized API; it must not erase a newer draft. Do not add a link to unfinished task detail. |
| Lookup loading/error | Delayed skeleton/status after 150ms, specific empty choices and Retry; preserve typed input. Do not present unavailable workload as zero or an inactive person as selectable. |
| Offline | Retain the draft and explain reconnect-before-save; no false queued/synced state. Reconnect must permit normal recovery without silently submitting. |
| Keyboard / responsive | `N`/`/` focuses the visible field or opens the phone sheet only outside editable controls, modifiers/composition and other active overlays. Enter respects IME composition. Tab, arrows and Escape have clear precedence; close restores the trigger. Preserve one draft across route/viewport changes rather than mounting independent desktop/phone drafts. |

Use logical CSS and current tokens; Input and user content `dir="auto"`, inserted names in `bdi`, Western digits and Bahrain calendar rules. Mirror directional icons only. Phone inputs are at least 16px and controls 44px; retain visible focus and 200% text support. Orange belongs to the phone capture trigger, not a row of decorative chips. Verify en/ar × light/dark × 375/1440, long names and accessible error/empty/loading/offline states.

## Reuse and delivery units

Existing assets/primitives: the Raedat BrandWordmark and font/token foundation; `Field`, `Input`, `Textarea`, `Button`, `Chip`, `Checkbox`, `Select`/`Combobox`; `Avatar`; `Sheet` with initial focus/restoration; `DatePicker` with explicit today/holidays; `ToastProvider`/`useToast`; TanStack AppDataProvider. The current Combobox moves focus into its own popup search, so it suits explicit pickers; inline `@`/`#` needs the input-attached interaction above. Keep a neutral shared toast-region name when capture joins project updates.

Useful existing message families are `Ui.field`, `Ui.date`, `Ui.close`, `Ui.undo`, `Shell.captureLabel`, `TaskErrors` and the sample-only `Ui.preview`/`Ui.overlays` copy. Add a dedicated real-capture namespace for live labels, states, ambiguity and receipts; do not reuse sample-only success claims. Replace Shell availability wording only when working entry is connected. Figma D-02 remains unfinished; D-26/D-43/D-57 authorize the local review path without claiming full Figma or staff usability completion.

D-67 adopts **P1-03a: capture context/minimal DTOs/authorized load, atomic checklist create and pure state/adapter tests**, then **P1-03b: shared composer, shell/project integration, J2/cache/Undo and bilingual end-to-end checks**. Work proceeds on one ID/PR at a time; the [build plan](07-build-plan.md) owns each part's acceptance criteria. Source/check evidence belongs in its implementation handoff, with no premature completion claim. D-66 resolves workload visibility; D-67 records the offline phase boundary.
