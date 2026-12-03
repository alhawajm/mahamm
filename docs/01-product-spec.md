# 01 · Product Spec

> **Working name:** Mahamm (مهام, "tasks"). Rename freely; the name appears only in `messages/*.json` and the app manifest.
> **Company:** Raedat (رائدات), raedat.bh. The app follows Raedat's visual identity (see `04-design-system.md`).
> **Owner:** Mohamed Al Hawaj, Head of Technology.
> **Status:** Approved for build. Changes go through `08-decisions-log.md`.

---

## 1. The one-sentence product

**An in-house task tool for a ten-person team that doesn't just store work, it makes sure nothing silently piles up.**

## 2. The problem we are solving

The team uses Microsoft Planner today. Tasks "just stack": they are created, forgotten, never closed, and nobody is reminded. The team works in one office and most requests are **spoken**, so many tasks never get written down at all. Management has to chase people for updates.

Root causes, in order of impact:

1. **Verbal requests are lost.** Capturing a task takes longer than forgetting it.
2. **Nothing forces a decision.** A task can sit overdue forever with no consequence.
3. **Reminders don't reach people**, or are so noisy they get ignored.
4. **No shared rhythm.** There is no moment each week where the team looks at what slipped and decides.
5. **Management has no glanceable view**, so it asks people directly.

## 3. Product principles (non-negotiable)

These settle arguments. If a feature request conflicts with one of these, the principle wins.

1. **Lighter than WhatsApp.** Capturing a task must take under 10 seconds on a phone. If the tool feels like admin work, people go back to chat.
2. **Every task has one owner and one date.** No shared ownership, no undated tasks once accepted.
3. **Nothing disappears silently.** Every task ends as *Done* or *Dropped with a reason*. Slipping is visible (rollover counter).
4. **Force decisions, not paperwork.** The system asks small, clear questions at the right moment (accept? new date? still blocked?). It never asks people to write reports.
5. **Visibility, not surveillance.** People see what everyone is working on. Personal numbers are private to the person and management. No activity tracking, no time tracking, no leaderboards.
6. **Saying "blocked" or "I need more time" is safe.** The design treats these as normal, useful information, never as failure.
7. **Bilingual by birth.** Arabic and English are equal citizens from the first commit. Right-to-left layout is never an afterthought.
8. **Calm and beautiful.** Quiet interface, color only where it means something, fast everywhere. See `04-design-system.md`.

The same everyday workspace serves every role. Use warm, plain language and keep decisions simple so everyone can take part in the conversation.

## 4. Users

| Person | Role in app | Main use |
|---|---|---|
| Chairman / CEO | `executive` | Asks for things, reads the weekly summary, glances at the overview on his phone |
| Head of Business Development | `manager` | Requests work, co-runs events, reviews |
| Head of Technology / BD Manager (Mohamed) | `admin` + `manager` | Owns the tool, runs the Sunday review, manages settings |
| Tech staff (2) | `member` | Daily task work; first users (pilot) |
| Marketing Manager | `manager` | Assigns and reviews marketing work, co-runs events |
| Graphic Designer | `member` | Receives many requests; heavy user of inbox and review loop |
| Marketing team (2) | `member` | Daily task work |

Everyone has a Microsoft 365 work account. Everyone does a bit of everything, so **work is organized by project, not by department**. Departments are tags used for filtering and reporting.

Personas and journeys: `02-user-journeys.md`.

## 5. The core loop

This loop is the product. Every screen exists to serve one step of it.

```
 Capture ──► Accept ──► Plan the day ──► Do ──► Close
 (5 sec)     (inbox)    (60 sec)        (visible)  (Done, or Dropped with reason)
                                              │
                         unfinished at week end ▼
                         Roll over (counter +1) ──► Sunday review: decide
```

1. **Capture.** One line, phone or desktop: `Sponsor list @Sara #Gala Thursday`. The parser recognizes person, project, date and priority. Voice works through the phone keyboard's microphone.
2. **Accept.** A task assigned to someone else lands in their **Inbox**. They accept it (and confirm a date), decline it with a reason, or merge it into an existing task. The requester is told. Self-created tasks skip the inbox.
3. **Plan the day.** Each morning, a 60-second flow: see what's overdue and due, tick what you'll do today. This is also how the team sees "who's working on what": people declare their day.
4. **Do.** Start a task (status *In Progress*, visible to all). Flag *Blocked* with a reason if stuck. Send *For review* if it needs sign-off.
5. **Close.** *Done*, or *Dropped* with a reason. Never silently abandoned.
6. **Roll over.** At the end of each work week (Thursday), every open task whose due date has passed gets its rollover counter increased. Tasks rolled over 3+ times are flagged as needing a decision.
7. **Sunday review.** A 15-minute in-person meeting run from one screen: what got done, what slipped, what's blocked, what's coming. Decisions are recorded in one click each.

## 6. Scope

### Version 1 (Phases 0–3, see `07-build-plan.md`)

- Microsoft sign-in for verified company tenant members, plus one-time personal-address invitations issued by verified Raedat staff (D-80)
- Arabic/English interface with full right-to-left support, per-user language
- Light, dark, and "follow system" themes
- Projects (standard and **event** type with event date and templates)
- Tasks: title, description, owner, requester, helpers, project, due date (+ optional time), priority, checklist, comments, activity history, private flag
- Statuses: To Do, In Progress, In Review, Done, Dropped; plus a Blocked flag with reason
- One-line capture with a deterministic bilingual parser
- Inbox for requests: accept / decline / merge
- My Day home screen with a 60-second daily plan
- Team view: who's working on what, right now
- Weekly cycle (Sunday–Thursday) with rollover counter
- Rules engine: reminders, overdue escalation, stale-task nudges, soft limit on tasks in progress
- Notifications: in-app updates and morning digest, phone push (installed web app)
- Sunday weekly review screen
- Management overview dashboard and personal stats
- In-app weekly summary for management (template-generated, no AI)
- Event templates (task lists counting back from the event date)
- File attachments on tasks (Phase 2)
- Recurring tasks (Phase 2)
- Settings: profile, notifications and quiet hours. Managers and admins can edit event templates. Admin settings also cover users, roles, holidays and rule thresholds.

### Phase 4 (later, only after v1 is stable and used)

- WhatsApp for urgent alerts (official WhatsApp Business Platform only)
- Office TV display mode
- AI features through the reserved "AI slot" (summaries, smarter capture)
- Search command palette improvements, keyboard power-user shortcuts beyond the basics

### Explicitly NOT building (non-goals)

- Time tracking or timers
- Activity monitoring, screenshots, "last seen" surveillance, leaderboards
- Gantt charts, dependencies, sprints/story points
- Custom statuses or custom fields per team
- Chat (the team talks in person; comments live on tasks)
- A separate client portal or guest role
- Native iOS/Android store apps (the installable web app covers phones)
- Paid AI APIs in v1

## 7. Success measures

Measured 4 weeks after each group joins.

| Measure | Target |
|---|---|
| Weekly active users in the joined group | ≥ 90% |
| Median time to capture a task (open → saved) | ≤ 10 seconds |
| Requests accepted or declined within 1 working day | ≥ 85% |
| Tasks without an owner or date (after acceptance) | 0, enforced by design |
| Tasks rolled over 3+ times | trending down week on week |
| Sunday review duration | ≤ 15 minutes |
| "I'd go back to Planner/WhatsApp" (quick team poll) | nobody |

## 8. Constraints

- **Budget:** near zero. Hosting on Railway (~USD 10–20/month estimate). No paid AI, no paid SaaS dependencies.
- **Team:** full-stack developers and a UI/UX team, all building with Codex.
- **Timeline:** no fixed date. Quality first, delivered in phases with real use after each.
- **Platform:** web app, mobile-first for capture and My Day, desktop-first for review and dashboards. Installable to phone home screen (PWA).
- **Region:** Bahrain. Business time zone `Asia/Bahrain` (UTC+3, no daylight saving). Work week Sunday–Thursday. Gregorian dates, Western digits by default.
