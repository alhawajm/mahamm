# 02 · Personas & User Journeys

How to read this file: each journey says **who**, **when**, **what they're feeling**, the **exact steps and screens**, the **target effort** (time or taps), and **what happens when things go wrong**. Designers design from these. Codex writes end-to-end tests from these (one Playwright test per journey, see `07-build-plan.md`).

Method used: journeys are mapped per persona and per goal, step by step, with the emotional state at each step and the pain points the design must remove. A journey is only "done" when the target effort is met in testing with a real team member.

---

## Personas

### P1 · Hassan, Chairman / CEO (`executive`)
- Uses the app on his **phone**, a few minutes a day, in English or Arabic.
- Gives most instructions **verbally**, walking around the office.
- Wants: to know what's late or stuck *without asking anyone*; confidence that what he asked for is tracked.
- Hates: dashboards full of numbers, having to learn software.
- **Design implication:** his whole experience must fit on one phone screen per question. Big numbers, plain sentences, no setup.

### P2 · Mohamed, Head of Technology & BD Manager (`admin`, `manager`)
- Owns the tool. Runs the Sunday review. Desktop most of the day, phone in meetings.
- Wants: the team to actually use it; clean data; fewer interruptions to chase people.
- **Design implication:** admin settings must be simple and safe; the review screen must work on the meeting-room screen.

### P3 · Sara, Graphic Designer (`member`)
- Receives requests from **everyone**. Most-overloaded person in the company.
- Wants: one clear list, fewer "is it done yet?" visits, protection from too many simultaneous requests.
- **Design implication:** inbox must be fast to triage; workload must be visible to requesters so they see she's busy before asking.

### P4 · Layla, Marketing Manager (`manager`)
- Assigns and **approves** marketing work; co-runs events with the Head of BD.
- Wants: a clear review queue; event checklists that build themselves.
- **Design implication:** "In Review" queue on her My Day; event templates.

### P5 · Ali, Developer (`member`)
- Desktop-heavy, keyboard-friendly, part of the **pilot group** (Phase 1).
- Wants: speed, keyboard shortcuts, not being nagged.
- **Design implication:** keyboard shortcuts for core actions; quiet notifications by default.

### P6 · Yousif, Head of Business Development (`manager`)
- Makes many requests, travels to meetings, co-runs events.
- Wants: to fire off a request in seconds and know it was received.
- **Design implication:** capture on phone + receipt confirmation when accepted.

> Names are placeholders for design and testing only. Seed data uses these names (see `05-data-model-and-rules.md` § Seed).

---

## J1 · First time in (onboarding)

**Who:** anyone, on first login. **Target:** under 60 seconds to reach a usable My Day.
**Emotional goal:** "Oh, this is simple."

| # | Step | Screen | Notes |
|---|---|---|---|
| 1 | Opens the link, taps **Sign in with Microsoft** | Sign in | Single button. No password fields anywhere. Logo, one line of value text in both languages. |
| 2 | Microsoft sign-in (often already signed in) | Microsoft | Only accounts in the company tenant are accepted. |
| 3 | Chooses language (العربية / English) | Welcome · step 1 of 3 | Pre-selected from browser language. Layout flips live when switching. |
| 4 | Chooses theme (System / Light / Dark) | Welcome · step 2 of 3 | Live preview card shows a task in each theme. |
| 5 | Thinks of one real task with a short title and a due date | Welcome · step 3 of 3 | Selects **Start my day**. Setup is skippable. |
| 6 | Lands on **My Day** with the capture bar focused or the phone add button focused | My Day | The empty state suggests adding one real task. If someone already sent a request, the Inbox badge shows it. |

**Failure handling:** account not in tenant → clear message in both languages. Staff with a verified Raedat work account can issue personal-address invitation links under D-80. In step 3, someone can enable notifications on their device or continue to My Day. On iPhone or iPad, open Mahamm from the Home Screen before enabling them.

---

## J2 · Capture a verbal request in 5 seconds ⭐ (the most important journey)

**Who:** Yousif, standing at Sara's desk, or Sara receiving a request verbally from the Chairman. **Target:** ≤ 10 seconds from unlocking the phone to saved, ≤ 3 taps plus typing.
**Emotional goal:** "Done, it's tracked, I can forget it."

| # | Step | Screen | Notes |
|---|---|---|---|
| 1 | Opens app from home screen | My Day | Capture bar is at the top (mobile: floating **+** button at bottom-end, thumb reach). |
| 2 | Types or dictates one line: `Sponsor list for Chairman @Sara #Gala Thursday !` | Capture sheet | The due-date control shows the inferred date. The user can open its calendar at any time. Other recognized parts appear as chips. `@` and `#` open autocomplete lists. |
| 2a | Optional: opens **Details** and adds checklist steps one at a time | Capture sheet | Enter or **Add step** adds an unchecked row. Remove a row if plans change. |
| 3 | Optional: taps **"Requested by"** to set the Chairman as requester | Capture sheet | When you log a verbal request *for yourself*, setting a requester means they get a receipt and see it under "Waiting on others". |
| 4 | Presses **Enter** / taps **Add** | Capture sheet | Saves instantly (optimistic). Sheet stays open for the next task; toast: "Added · Sent to Sara's inbox" with **Undo** (5 s). |

**Rules that make this work:**
- If no date is given: self-assigned tasks default to **end of this work week** (Thursday); tasks for others have no date until the receiver accepts and sets one.
- If no person is given: owner = me.
- If no project: task is "No project" (still visible in My Day and Team).
- Chips can be removed with one tap if the parser guessed wrong (e.g. "Thursday" in a title).
- Works fully in Arabic: `قائمة الرعاة @سارة #الحفل الخميس !`

**Failure handling:** Capture keeps working offline after it has loaded the workspace. Add saves the task on the device, clears the input, and shows that it will sync. Mahamm sends the original task when the account reconnects or reopens the app online. If a saved person or project has since become unavailable, the task stays available for review in Capture. Unknown or ambiguous `@name` still prompts for a choice. A failed device write keeps the draft in the form. Online save errors continue to offer Retry for the original attempt while keeping later edits.

---

## J3 · Receiving a request (Inbox)

**Who:** Sara. **Target:** triage each request in ≤ 2 taps.
**Emotional goal:** "I'm in control of what I say yes to."

| # | Step | Screen | Notes |
|---|---|---|---|
| 1 | Gets a push: "Yousif sent you: Sponsor list (Thu)" | Push | Tapping opens the request directly. |
| 2 | Sees the request card: who, what, suggested date, project, her current load ("You have 4 tasks due this week") | Inbox | Load hint helps her answer honestly. |
| 3a | **Accept**: confirms or changes the date → task joins her list | Inbox | Requester is notified: "Sara accepted · due Thu 29 Oct". |
| 3b | **Decline**: picks a reason (Not mine / No capacity / Need more info / Other + text) | Inbox | Requester notified with the reason; the task returns to them to reassign or drop. |
| 3c | **Merge**: picks an existing task it duplicates | Inbox | Requester becomes a helper on the existing task and is notified. |
| 3d | **Ask**: writes a question; request stays pending | Inbox | Requester notified; reply shows on the card. |

**Rules:** at **1 working day**, the receiver sees the wait on the existing My Day digest row. At **2 working days**, the requester receives an Inbox-linked notice if the request is still pending. These are the default thresholds. Reassigning the request restarts the clock (D-92). Requests from the `executive` role show a **"From Chairman"** marker and sort to the top (they still use the inbox; see decision D-07).

---

## J4 · Morning: plan my day (60 seconds)

**Who:** everyone, each working morning. **Target:** ≤ 60 seconds.
**Emotional goal:** "I know exactly what today looks like."

| # | Step | Screen | Notes |
|---|---|---|---|
| 1 | Opens **Daily digest** from My Day or from the workday reminder in the notification tray | My Day / Notifications | New requests, reviews, overdue and due-today work in one place. One reminder per working day, at 07:30 by default, when there's something to review. |
| 2 | Opens My Day: a card says **"Plan your day"** | My Day | Card only appears if today isn't planned yet. |
| 3 | Step 1 · **Overdue first**. Check the original deadline, then choose *Today* or an available option from the More menu. | Plan sheet | Today keeps the existing deadline and includes the task in the draft. |
| 4 | Step 2 · **Pick today's tasks**: suggested list (due today, due soon, in progress); tick to plan | Plan sheet | Shows a calm counter: "5 tasks planned · You usually finish 4". Warning only, never blocking. |
| 5 | Taps **Start my day** | My Day | Saves all overdue decisions and selected tasks together. Planned tasks display in My Day. Overdue work with an unchanged deadline shows Planned today in Overdue. Shared planned tasks appear on the person's Team page. |

**Failure handling:** skipped planning → My Day still works; the card stays until noon, then hides quietly. No guilt messages.

---

## J5 · Doing the work: start → blocked → review → done

**Who:** Ali (desktop). **Target:** every status change is one click or one keyboard shortcut.
**Emotional goal:** "Updating takes no effort, and people stop asking me."

| # | Step | Screen | Notes |
|---|---|---|---|
| 1 | Clicks **Start** on a task (or presses `S`) | Task detail / row | Status → In Progress. Team view shows "Ali · working on: API for gala registration · since 10:12". |
| 2 | Gets stuck; clicks **Blocked** (`B`), writes "Waiting for venue API key from Yousif", optionally tags `@Yousif` | Task detail | Requester and tagged person notified. Task shows a red **Blocked** label everywhere. |
| 3 | Yousif replies in comments; Ali clicks **Unblock** | Task detail | Blocked time is recorded (for the review, not for blame). |
| 4 | Ticks checklist items as he goes | Task detail | Progress "5 of 7" shows on the task row. |
| 5 | Clicks **Done** (`D`) | Task detail | A small, satisfying check animation. Requester notified. Task moves to "Done today" (collapsed). |

**Stale rule:** In Progress with no update for 3 working days → gentle nudge to owner ("Still on this?" with *Yes, still working* / *Blocked* / *Done*). 5 working days → requester is told.

---

## J6 · Review loop (design approval)

**Who:** Sara (designer) and Layla (marketing manager). **Target:** approve or return in ≤ 2 clicks.

| # | Step | Screen | Notes |
|---|---|---|---|
| 1 | Sara attaches the design, clicks **Send for review**, picks reviewer (defaults to requester) | Task detail | Status → In Review. Reviewer notified. |
| 2 | Layla sees it in **"Waiting for your review"** at the top of her My Day | My Day | Review items always sort first: they unblock someone else. |
| 3a | **Approve** → task Done, Sara notified | Task detail | |
| 3b | **Return with changes** (comment required) → status back to In Progress, Sara notified with the comment | Task detail | |

---

## J7 · Something slips (overdue → escalation → decision)

**Who:** system → owner → requester → Sunday review. **Emotional goal:** "The tool reminds me before anyone has to."

| When (working days) | What happens | Who is told |
|---|---|---|
| Due today, 07:30 | Included in morning digest | Owner |
| Due time −1 h (if a time is set) | Push | Owner |
| Overdue, next morning | Task appears in **Overdue** at top of My Day; plan flow forces a decision | Owner |
| Overdue by 2 working days | "Ali's task *X* is 2 days late" | Requester (if different from owner) |
| Overdue by 5 working days | Appears in management **Exceptions** list | Managers / executive (overview + weekly summary) |
| End of work week, still open & past due | Rollover counter +1, ↻ badge | Owner (in Sunday's morning digest) |
| Rolled over 3+ times | Flagged **Needs decision** on Sunday review | Shown in meeting |

Decisions available in My Day, Weekly Review, and Overview: **New date** · **Hand over** · **Split** · **Drop with reason**. Split asks for a title and due date for one smaller follow-up. The follow-up and the original task's closure save together. Open the follow-up from the original's activity when you have access to it.

---

## J8 · Sunday weekly review (15-minute in-person meeting)

**Who:** whole team, Mohamed presenting on the meeting-room screen. **Target:** ≤ 15 minutes.
**Emotional goal:** "We decide things here, and we leave aligned." Never a blame session.

Screen sequence (one per section, big type, arrow keys or swipe to advance):

1. **Done last week** — count + list grouped by person. Starts on a positive note.
2. **Needs a decision** — open shared tasks that are overdue or have rolled over, oldest due date first. Each row offers the actions the person can take: New date · Hand over · Drop. Mahamm records saved decisions in the task history.
3. **Blocked** — what's stuck and who's helping. The task owner or management can add a helper on the spot. The current owner and the blocked reason stay on the task.
4. **Coming up** — events in the next 30 days with a progress bar; tasks due this week per person.
5. **Load check** — the total number of open shared tasks due this week. In the workspace, each person can see their own count and management can see the team's named counts. Use this to talk about who could use a hand.

Management can finish the review. Mahamm saves the date for everyone and keeps the review available all week. The weekly summary appears in Team Overview and sends a notice in Mahamm.

---

## J9 · Chairman's week

**Who:** Hassan, on phone. **Target:** understand the company's week in under 2 minutes.

| # | Step | Screen | Notes |
|---|---|---|---|
| 1 | Opens **Weekly summary** after its Sunday notice | Mahamm notification tray | A short report shows work finished, on-time rate, late and blocked work, decisions, and upcoming events. |
| 2 | Taps **Open overview** | Overview (mobile) | Four large tiles, then "Needs attention" list (max 5 items) with plain-language reasons. |
| 3 | Asks for something in person; the colleague logs it with him as requester (J2 step 3) | Notifications | The receipt shows who recorded the task, its title and due date. Phone delivery follows the requester’s notification settings. |
| 4 | Opens **My requests** to see the status of work he asked for | My Day › Waiting on others | Everyone can open their own list. Dated work is ordered by due date and time, followed by requests without a date. |

---

## J10 · Planning an event from a template

**Who:** Layla and Yousif. **Target:** a complete event plan in under 3 minutes.

| # | Step | Screen | Notes |
|---|---|---|---|
| 1 | **New project › Event**, name "Annual Gala 2026", event date 15 Dec | New project | |
| 2 | Picks template "Standard event" | New project | Preview shows tasks with dates counted back from the event: "Venue booked · 8 weeks before → 20 Oct". |
| 3 | Picks owners for any steps ready to assign | Template apply screen | Each colleague receives one Inbox notice for the batch. Steps with no owner stay visible on the plan until assigned. A step assigned to the person creating the plan becomes their accepted task. |
| 4 | Event project page shows a **countdown** and tasks grouped by "weeks before event" | Project (event) | Progress bar: done vs total, and "On track / At risk" label. |

Managers and admins can edit templates from Settings › Templates. Editing a template applies to future plans.

---

## Cross-journey rules

- **Every journey works in both languages and both themes.** E2E tests run each journey in `ar` and `en`.
- **Every action gives feedback within 100 ms** (optimistic UI), with undo for anything destructive.
- **Every empty state offers the next action.**
- **Phone and desktop are both first-class**, but: capture/My Day/inbox are designed phone-first; review/overview/project boards desktop-first.
