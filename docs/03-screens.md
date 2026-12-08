# 03 · Screens

Screen-by-screen specification. Each screen lists: **purpose**, the **one primary action**, **layout** (phone and desktop), **content**, **states**, and **notes**. Visual rules come from `04-design-system.md`; behavior rules from `05-data-model-and-rules.md`.

Rule for every screen: **one thing leads.** If you can't say in one sentence what the user should look at first, the screen isn't ready.

---

## Navigation

### Desktop (≥ 1024 px)
- **Sidebar** on the start side (left in English, right in Arabic), 240 px, collapsible to 64 px icons.
  - Home · Inbox (badge) · Calendar · Projects (expandable list of pinned projects) · Team
  - Bottom: Settings, user avatar menu (language, theme, sign out)
- **Top bar**: capture bar (always visible, `N` or `/` focuses it), search (`Ctrl/⌘ K`), notifications bell.
- Task detail opens as a **side panel** (480 px) on the end side; the list stays visible. `Esc` closes.

### Tablet (640–1023 px)
- Sidebar collapsed to icons; task detail opens as a full-height overlay panel.

### Phone (< 640 px)
- **Bottom navigation** (5 slots): Home · Inbox · **＋** (capture, raised, center) · Calendar · More (Projects, Team, Settings)
- Task detail is a full screen with a back button (mirrored in RTL).
- Sheets slide up from the bottom for capture, plan, decline reasons, date pickers.
- Minimum touch target 44 × 44 px.

Capture availability (P1-03b): the desktop/tablet bar and phone center plus open working capture. `N` or `/` focuses the bar outside editable fields or dialogs. Welcome focuses the desktop input, or the phone's working plus trigger.

### Keyboard shortcuts (desktop)
| Key | Action |
|---|---|
| `N` or `/` | Focus capture bar |
| `Ctrl/⌘ K` | Search / jump to |
| `G` then `D` / `I` / `T` / `P` | Go to Home / Inbox / Team / Projects |
| `J` / `K` | Next / previous task in list |
| `Enter` | Open task |
| `S` | Start |
| `B` | Toggle blocked |
| `R` | Send for review |
| `D` | Done |
| `Shift+D` | Set due date |
| `Esc` | Close panel / sheet |
| `?` | Show shortcuts |

Shortcuts never fire while typing in a field. Shortcut letters use physical keys in both languages. The keyboard help in Search has an on-device switch for letter and punctuation shortcuts. The Search button, `Ctrl/⌘ K`, and ordinary Enter and Escape behavior stay available. [WCAG character key shortcuts](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html)

---

## S01 · Sign in

Work accounts use **Sign in with Microsoft**. When personal invitations are enabled, invitees use the link a Raedat teammate shares and set up a passkey. Returning personal-account members choose **Sign in with a passkey** on this screen (D-80).
- **Purpose:** get in. **Primary action:** "Sign in with Microsoft".
- **Layout:** centered card on the page background with one Raedat contour element cropped off a corner behind it; Raedat logo lockup, product name, one line ("Your team's work, clear and on time." / «عمل فريقك، واضح وفي وقته.»), the button, a language toggle in the corner.
- **States:** error "This account isn't part of Raedat. Ask Mohamed to add you."; loading on the button.
- **Notes:** no email/password fields, ever.

## S02 · Welcome (first run, 3 steps)
- **Purpose:** choose a language and appearance, then start using Mahamm. **Primary action:** Continue.
- **Layout:** one step per screen, progress dots, Skip in the corner. The third step suggests adding one real task with a short title and a due date. Completing setup opens Home with capture focused.
- **Notes:** see J1. Settings has the same language, appearance and device notification options. Step 3 offers optional notification setup and an Install Mahamm action when the browser can show its install prompt. On iPhone or iPad, the device instructions explain how to add and open Mahamm from the Home Screen.

## S03 · Home and My Day
- **Purpose:** what do I do now? **Primary action:** start the next task (or plan the day if not planned).
- **Layout (top to bottom):**
  1. **Home** with a greeting, today’s Bahrain date, and links to the Today, Overdue, To review, and Upcoming counts.
  2. **Plan your day** card (only if not planned yet; hides at 12:00)
     - **Daily digest** is collapsed by default. Open it from My Day or from its notification to see new requests, reviews, overdue and due-today shared work, and Sunday rollovers. Links open in the focused Inbox or Task Detail. See D-79.
  3. **Waiting for your review** (only if any) — always first, unblocks others
  4. **Overdue** (danger heading, count) — each row with quick decision buttons
  5. **Today** — work in progress, tasks planned for today, and tasks due today. In-progress work appears first with a subtle "Working on" highlight. A task already shown under Review or Overdue appears only there (D-70, D-120).
  6. **Upcoming** — remaining open tasks the viewer owns, sorted by deadline with five shown first. Expand the list for later work, or open or start a task here. Starting it moves it to Today and preserves the deadline and plan.
  7. **Waiting on others** — tasks I requested from others, with their status (collapsed by default)
  8. **Done today** — collapsed, count only ("4 done today ✓")
- **Task row content:** status icon (tap to cycle To Do → In Progress → Done; long-press/right-click for all statuses) · title · chips: project, due (relative: "Today", "Thu", "2d late"), rollover ↻n, blocked, priority icon · owner avatar (only when not me) · checklist progress "3/7".
- **First task action:** a direct status action tapped while Home starts shows pending feedback. It runs once when Home is ready if the button still represents the same task and action. Escape, Tab, a click away, or leaving Home clears the pending press (D-122).
- **Needs decision:** show the label in the task row details when open work reaches the configured rollover or overdue threshold. See `05` §9.
- **Overdue decisions:** open the task row actions to set a new date, hand over where permitted, split, or drop with a reason. Split uses the same title and due date fields as Weekly Review and Overview. Task Detail activity links to the follow-up when the viewer can open it (D-105).
- **Opening a task:** the title opens Task Detail and preserves the list behind the desktop panel. Phones show a full-screen task view. The task URL works directly on either size.
- **Home links:** Weekly review opens the existing meeting workspace and shows when it is review day. People with Overview access can open Team overview from Home. Calendar is available from the main navigation.
- **My requests:** open it from Waiting on others, including when there is no work waiting today. See work you requested in one due-date-ordered list. Accepted work shows its current task stage and opens Task Detail. Other rows show the Inbox outcome and open the corresponding Sent request.
- **States:** empty → "Nothing on your plate. Add a task or check the Inbox."; all done → "All done for today. Nice work." with a small illustration; loading → skeleton rows (never spinners).
- **All my tasks:** open it from the Home header to see every accepted task you own, including future dates and your private tasks. Active work is grouped by To Do, In Progress and In Review. Done and Dropped appear under Closed tasks. Each row shows the due date, project when present, current block reason when blocked, and the latest visible Task Detail comment when present. Open the task to see the full note and timeline. Pending requests are handled in Inbox.

## S03b · Calendar

- **Purpose:** see your tasks by due date. **Primary action:** select a date, then open a task.
- **Layout:** month grid opening on Bahrain today, with task counts on dates and a list for the selected date. The list sits beside the grid on a wide screen and below it on phones. Previous, Next and Today controls move between dates and months. The week starts Sunday and Friday and Saturday remain selectable.
- **Scope:** accepted tasks you own, including completed work and your private tasks. Requests and dropped tasks stay in their existing views. The list shows status, due time and project when present. Holidays identify the day without shifting dues.
- **States:** empty dates say there are no tasks due. Loading, error and offline states stay inside the list area so the month grid remains usable. Each date button announces the full date and task count when available.

## S04 · Capture (bar on desktop, sheet on phone)
- **Purpose:** add a task in seconds. **Primary action:** Add (Enter).
- **Layout:** single text field with placeholder rotating examples in the current language ("Try: Prepare report @Ali Thursday"). The **Due date** control sits beside the field on desktop and below it on phones. It opens a calendar and shows the selected or inferred date. Other recognized parts appear as live chips. Details is collapsed and contains Requested by, Description, Checklist, and Private.
- **Due date and checklist (D-121):** choose a date before or after writing the title. A picked date takes precedence over a typed date, and clearing the choice restores the inferred date. In Checklist, enter one step and press Enter or Add step. Each row can be removed. Adding the task saves the steps in order, including any text still in the step field.
- **Keyboard focus (D-123):** clearing a date returns focus to the title immediately. The next keyboard action can reopen the calendar without losing focus.
- **Behavior:** see J2 and parser spec in `05-data-model-and-rules.md` §6. On a cold phone load, pressing `+` shows the button's pending state and opens the same capture sheet as soon as it can accept input. Field keeps focus after adding. `@` / `#` open autocomplete (people show avatar + current load "4 this week"). Arrow keys + Enter select.
- **Notes:** the field accepts mixed Arabic/English text with `dir="auto"`. Requested by and explicit choices for unresolved people or projects use the device’s standard selection control. Once the workspace has loaded, these choices and offline Add work in the same composer. A count shows tasks waiting to sync. A saved task that needs attention opens for review in the same composer.

## S05 · Inbox
- **Purpose:** respond to requests. **Primary action:** Accept.
- **Layout:** list of request cards, newest first, "From Chairman" requests pinned top. Card: requester avatar + name, relative time, title, project chip, suggested date, my load this week. Buttons: **Accept** (primary), Decline, more menu (Merge, Ask).
- **Accept:** opens a compact date picker pre-filled with suggested date (or end of week). One tap confirms.
- **Decline:** sheet with reason chips (Not mine / No capacity / Need more info / Other) + optional text. Required reason.
- **Tabs:** *For me* (default) · *Sent by me* (requests attributed to or recorded by me, with their status and the receiver's response). Clarifications appear on the request. Declined requests offer Reassign, Do it myself, and Drop. Closed requests show the recorded merge or cancellation outcome.
- **States:** empty → "Inbox zero. Nothing waiting for you." (calm illustration).

## S06 · Plan my day (sheet)
- **Purpose:** commit to today in 60 seconds. **Primary action:** Start my day.
- **Layout:** two steps in one sheet. Step 1 Overdue (only if any) shows each original deadline. *Today* tentatively includes the task. A More menu contains *New date*, *Hand over* when permitted, and *Drop*. Step 2 Pick for today shows the included overdue tasks, a checklist of suggestions (in progress, due today, due this week, high priority), and a counter such as "5 planned · you usually finish 4". "Add another" opens Capture inline. Back preserves choices for review. Start my day saves the overdue decisions and selected tasks together (D-74).
- **Notes:** "usually finish" = median completed tasks per working day over the last 20 working days (hidden until 10 days of history exist).

## S07 · Task detail
- **Purpose:** see and update one task. **Primary action:** the next logical status (Start / Done / Approve, depending on state and viewer).
- **Layout:**
  - Header: status pill (menu), title (inline editable), action buttons (Start, Blocked, For review, Done), more menu (Duplicate, Make private, Drop…, Delete for creator within 10 minutes only).
  - Properties block (two-column grid on desktop, stacked on phone): Owner · Requested by · Helpers · Project · Due (date + optional time) · Priority · Created.
  - Blocked banner (if blocked): reason, since when, who can unblock, Unblock button.
  - Checklist: add item inline, drag to reorder, progress bar.
  - Description: simple rich text (bold, italic, lists, links). Markdown shortcuts.
  - **Attachments (P2-08):** choose files or drop them in Task Detail. Each file can be up to 25 MB. Supported images show a small preview. Select the filename to download the original. The uploader or a person who can edit the task can remove it from its menu (D-101).
  - **Repeat (P2-09):** the owner of an accepted task can open More actions → Repeat, choose workdays and a repeat interval, and see the next due date after saving. Stop repeating leaves copies already created in place. The schedule uses the original task's title, owner, project, visibility and checklist, with the checklist reset on every copy (D-102).
  - **Activity** timeline merged with comments: comments are prominent; system events (status changes, date changes, decisions) are small muted lines. Comment box at bottom with `@mention`.
- **States:** Dropped → banner with reason and "Reopen". Done → banner "Completed Wed 28 Oct by Sara" + "Reopen".
- **Permissions:** accepted shared tasks support comments from any active viewer. A private task supports comments from its owner. Pending and declined request discussion follows Inbox rules (D-71). Helpers are shown in the properties. A visible task's Duplicate action opens a fresh copy draft with its title, description and unchecked checklist. The person creating the copy chooses a due date (D-72).

The Repeat label follows the familiar task-level controls in Planner. The existing sheet gives the repeat options room on a phone while keeping everyday task actions in view when the sheet is closed. [Recurring tasks in Planner](https://support.microsoft.com/en-us/planner/recurring-tasks-in-planner) · [Nielsen Norman Group on bottom sheets](https://www.nngroup.com/articles/bottom-sheet/)

## S08 · Team
- **Purpose:** who's working on what, right now. **Primary action:** open a person's tasks.
- **Directory:** one linked card per active teammate. Show three columns on large desktop, two at intermediate widths, and one on phones. Show the teammate’s profile photo or initials, name, and department. **Now** shows shared tasks in progress, with the time the current work started. Members get a localized alphabetical directory. Management sees people with a shared blocker first, followed by localized alphabetical order (D-75).
- **Directory counts:** the person and management can see the number of today's planned tasks completed ("2 of 5") and open blocked and overdue totals on cards. Other viewers' cards omit these numbers.
- **Person page:** **In progress**, followed by the rest of their declared **Today** plan, then remaining open work due by the end of **This week**. A task already in progress carries its **Planned today** label. Each task appears once and opens Task Detail. The header links to S13 for the person and authorized management.
- **Visibility:** all Team surfaces show accepted shared work only, including a person's own card and page. Current task start time is the only activity-time signal.
- **Design handoff:** [English desktop directory](https://www.figma.com/design/OgDLLHBcSXIKa8SjV7NhuP?node-id=12-2) and [Arabic dark phone person page](https://www.figma.com/design/OgDLLHBcSXIKa8SjV7NhuP?node-id=12-3154) represent the reviewed D-03 Team slice. The source file has the matching English and Arabic, light and dark, phone and desktop variants.

## S09 · Projects list
- **Purpose:** find a project. **Primary action:** open project; secondary: New project.
- **Layout:** pinned first, then active, then archived (collapsed). Row: name, type icon (event shows date + countdown "in 48 days"), owner, progress bar (done/total), health label (On track / At risk / Off track), open task count.
- **Filters:** department tag, type, mine.

**P1-02b implementation boundary (automated QA complete):** real project rows, create/edit sheets, actor-scoped pins, archive/restore and server-guarded empty deletion are implemented. Keep pinned active projects before other active projects and collapse archived projects. One Filters sheet reveals department/type/**Owned by me**; optional project metadata stays behind More details. Progress/health come from the service, with a tap/keyboard-accessible health reason. Event dates use localized day/month/year and Western digits; countdowns remain P3-05. Validation and publication evidence are tracked separately in [P1-02b](p1-02b-validation.md).

**P3-05 event creation.** Choose Event, enter a date and pick a template if needed. The preview shows dates after Bahrain workday adjustments. Choose owners as needed from the preview before saving the project.

## S10 · Project page
- **Purpose:** see a project's work. **Primary action:** add a task to this project (capture bar pre-filled with `#project`).
- Capture refreshes its project choices after a project is created, edited, archived or restored. A new project is available when its detail page opens.
- **Header:** name, owner, department tags, health label with reason on hover/tap ("2 tasks overdue"), progress bar, members.
- **Views (toggle, remembered per user):** **List** (default; grouped by status, or by "weeks before event" for events) and **Board** (columns: To Do · In Progress · In Review · Done; drag between columns; Done column shows last 7 days only).
- **Event projects:** countdown banner ("Gala · 15 Dec · in 48 days"), a horizontal timeline strip of weeks-before-event with task dots.
- **Unassigned steps:** saved template steps with no owner stay in a separate section on the project. A project editor can choose an owner while the project is active. The accepted task groups and progress use the same visible work as the standard Project view.
- **Filters:** owner, due (overdue / this week / later), blocked only.

**P1-09 Board.** The work section has a List / Board switch. The account remembers this choice across projects and devices, with List as the first-use default. Status lanes run from the start side. Four lanes fit wide desktop. On narrower screens, scroll the board or choose a status. A task title opens Task Detail. Its move handle supports drag, keyboard, and a tap menu for the allowed destinations. Review and work-in-progress confirmation use the existing Task Detail forms. Done shows the current Bahrain date and the six previous calendar dates. List keeps closed history.

[Desktop Board handoff](https://www.figma.com/design/OgDLLHBcSXIKa8SjV7NhuP?node-id=15-2378) · [Arabic phone Board handoff](https://www.figma.com/design/OgDLLHBcSXIKa8SjV7NhuP?node-id=15-2650)

**P1-02b implementation boundary (automated QA complete):** the real project header and accepted-only, status-grouped task list are implemented with progressive owner/due/blocked filters. Task statuses are static display here; closed list history remains available without the board's seven-day cutoff. People is the privacy-filtered derived group from D-62, not membership settings. Working capture is P1-03, task detail/lifecycle interactions remain their named UI milestones (detail P1-06), Board is P1-09 and advanced event countdown/timeline/templates are P3-05. Do not expose unfinished Add task, task-detail or status-cycle controls. D-53's plain capture availability stays in place until capture works.

## S11 · Weekly Review (Sunday)
- **Purpose:** decide, together, in 15 minutes. **Primary action:** the decision buttons on each row; then "Finish review".
- **Layout:** presentation mode, five sections (see J8): Done last week · Needs a decision · Blocked · Coming up · Load check. Large type (base 18 px), arrow-key navigation, section progress at top, works on a 1080p TV at 3 m distance.
- **Notes:** available to everyone; decision buttons enabled for managers and the task owner. Available all week but highlighted on Sundays.
- **Shared screen (D-97).** Present review opens a focused meeting view. Task and event titles are text in the presentation and link to detail in the workspace. Coming up groups open shared tasks due this Bahrain work week by person, in alphabetical order, after upcoming events. The timestamp shows when the data was refreshed. The current section stays in place when data refreshes every five minutes or the connection returns. A completed review shows the Bahrain completion date in the last section.
- **Meeting decisions (D-100, D-105).** An action menu beside each eligible task keeps the list easy to scan. Task owners and management can pick a new date, split overdue work, drop with a reason, or add a helper to blocked work where applicable. Direct handover follows the existing management permission. The presentation shows the team total in Load check. The workspace also shows the viewer's named count or all named counts for management. Everyone can see when the review is complete.

## S12 · Overview (managers, executive, admin)
- **Purpose:** company health at a glance (5-second test). **Primary action:** open an item from "Needs attention".
- **Layout:**
  1. **Four stat tiles:** Done this week (vs 4-week average, ▲/▼) · On-time rate, last 4 weeks (%) · Late now · Blocked now. Each tile is tappable → filtered list.
  2. **Needs attention** (max 5 rows, plain-language reason; rules in `05` §9): "Venue contract · Gala · 6 days late · Yousif", "Sara has 9 tasks due this week".
  3. **Completed per week** — bar chart, last 12 weeks, single series.
  4. **Project health** list — every active project with health label and progress bar, worst first.
  5. **Workload this week** — horizontal bars, tasks due this week (incl. overdue) per person, sorted descending; dashed line at `workload.softLimit`.
  6. **Upcoming events** — next 60 days, countdown + progress.
- **Phone:** tiles in a 2×2 grid, then Needs attention; charts below the fold.
- **Every chart has a "View as table" toggle.**
- **Needs attention.** Show the five highest-priority shared items under the rules in `05` §9. Escalated tasks keep the Decide menu with New date, Hand over when permitted, Split, and Drop with a reason. Other rows link to the task, person, or event. If the task changes while a decision is open, Mahamm keeps the newer details and asks the person to review them before trying again.
- **Tile details.** A tile opens a list of the tasks behind its number. On-time lists use the deadline saved at completion. The list rechecks permissions when it opens, and the tile gets focus back when it closes.
- **Chart details.** A person can inspect values with a pointer, touch, or the keyboard. The value appears in a reserved line below the plot. The table view shows every value and preserves the workload threshold label. [WAI hover and focus guidance](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html) · [Accessible charts checklist](https://analysisfunction.civilservice.gov.uk/policy-store/charts-a-checklist/)
- **Overview handoff.** Use the bilingual browser snapshots and the visual rules in `04` §10 for S12. The existing Figma file has no Overview frame, and the Starter tool limit blocked further access. Use the screenshot handoff in the build plan without changing the Figma plan.
- **Weekly summary.** Open the latest report from the Overview header or open a specific week from its notice. The bilingual report starts with the finished workweek and four metrics, then lists attention items, review decisions when a review ran, upcoming events, and project highlights. Use the same metric tiles and progress bars as Overview. The report has one **Open Overview** action and keeps the existing primary navigation.

## S13 · My stats (personal)
- **Purpose:** private reflection, not judgement. **Primary action:** none (read).
- **Content:** done this week / month, on-time rate, average days from start to done, rollovers this month, a 12-week bar chart of completed tasks. Copy is supportive ("You closed 14 tasks this month. 2 rolled over more than once; worth a look.").
- **Visibility:** self + managers/executive/admin.
- **Entry:** My stats in the account menu and View stats on an active teammate’s page for authorized viewers. The date range and task visibility follow `05` §9. The summary and chart stay read-only and use the same chart controls and table view as Overview.

## S14 · Notifications
- **Purpose:** catch up. **Primary action:** open the related task.
- **Layout:** panel from the bell (desktop) or full screen (phone); grouped Today / Earlier; unread dot; "Mark all read". Each item is a sentence with the actor's avatar.
- **Behavior:** group by the Bahrain calendar date. Opening the panel leaves unread items in place. Opening an update marks it read and opens Task Detail or focuses the authorized request in Inbox. A visible merged task opens directly. Users can load earlier pages.

## S15 · Settings
- **Profile:** read-only name and department tag. A Microsoft profile photo appears after Mahamm retrieves it at work sign-in. Use initials for personal accounts and when a work photo is unavailable (D-115). Work names come from Microsoft. Personal-account names are entered during invite setup.
- **Preferences:** language and theme (System / Light / Dark) apply immediately. Show the fixed Sunday week start. Save quiet hours and the in-app digest reminder schedule together. Quiet hours apply to phone notifications in Phase 2. The digest is always available on My Day.
- **Device notifications:** turn delivery on or off for this browser or installed copy of Mahamm. Once enabled, send a test to the same device. Permission and delivery status appear next to the control.
- **Invitation links:** verified Raedat work accounts can create a personal-email invitation, copy the one-time link, and cancel their own pending invitations. The employee sends the link to the intended person.
- **Templates:** managers and admins can create or edit event templates from Settings. Saved plans keep the steps they were given.
- **Admin only:** Users & roles (change role, sign-in access, or department), Departments (add and rename), Public holidays, Workspace rules, and System. The last active administrator must retain active administrator access.
- **Public holidays:** enter a Bahrain date and the holiday’s name in both languages. Edit or remove a holiday from its row. The saved dates are used by workday reminders, planning, recurrence, and Calendar.
- **Workspace rules:** one form for the workspace rules in use. Personal digest reminders stay in Preferences.
- **System:** show the application version and release revision when available, when the web process started, database status, and recent scheduled job outcomes. Device and email test actions are for the signed-in admin. Email is available when Outlook is configured.
- **Report a problem:** a quiet link at the end of Settings opens the device’s email composer addressed to the active verified work-account administrator. The draft contains a localized subject and an empty body. [The `mailto` URI scheme](https://www.rfc-editor.org/rfc/rfc6068.html)

## S16 · Search (`Ctrl/⌘ K`)
- The magnifying glass opens a focused search dialog with arrow-key results and Escape to close. Search finds tasks by text or owner, projects by text, and people by either display name. Arabic spelling variants are normalized. Task results include status and project when present.
- An empty query shows recently opened items from this tab and quick actions for New Project and Review. The server checks the current account’s access before showing any recent item. The palette searches accepted tasks the viewer can open.
- Loading, disconnected, no results, and retry states leave the input available. [WAI editable combobox](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-autocomplete-list/) · [WAI modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)

---

## Universal states

| State | Rule |
|---|---|
| Loading | Skeletons shaped like the content. Show only after 150 ms to avoid flicker. |
| Empty | Friendly sentence + the next action button. Never a blank area. |
| Error | Plain-language message, what to do, a Retry button. Never a stack trace or error code alone. |
| Offline | Thin banner shows connection status. Capture can save to the device once the workspace has loaded, and queued tasks show their sync status. Other screens show the actions available offline. |
| Permission denied | "This is private" or "Only managers can see this" with a way back. |
| Saving | Optimistic update; on failure, revert and show a toast with Retry. |

## Copy & tone

- Short, warm, direct. Address the person by first name in greetings only.
- Never blame. "2 days late" not "You failed to…". "Still on this?" not "Inactive task".
- Celebrate quietly: "All done for today. Nice work." / «أنجزت كل مهام اليوم. عمل رائع.»
- All copy lives in `messages/en.json` and `messages/ar.json`. Codex drafts the Arabic copy and checks it in the Arabic app. The Raedat team’s native Arabic review takes place after v1 development (D-108).
