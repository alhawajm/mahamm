# 05 · Data Model & Business Rules

This file is the contract for behavior. If code and this file disagree, the code is wrong (or this file needs an explicit update via `08-decisions-log.md`). Every rule here gets a unit test.

---

## 1. Time, dates and working days (read first)

Time bugs are the classic way reminders fire at 3 a.m. These rules are absolute.

- **Business time zone:** `Asia/Bahrain` (UTC+3, no daylight saving). Constant `BUSINESS_TZ` in `src/lib/time.ts`. Every user sees business time; there is no per-user time zone in v1.
- **Store instants as UTC** (`timestamptz`). Convert to `BUSINESS_TZ` only for display and for "what day is it" decisions.
- **Due dates are calendar dates** (`date` column, no time zone), with an **optional** due time (`HH:mm`, business time). The effective deadline instant is `dueDate` at `dueTime` (or 23:59) in `BUSINESS_TZ`.
- **Work week:** Sunday–Thursday. Friday and Saturday are the weekend.
- **Working day** = a Sunday–Thursday date that is not in the `Holiday` table.
- Helpers (all pure, all unit-tested, all take an explicit `now`/date argument; never call `new Date()` inside rule logic):
  - `todayInBusinessTz(now)`
  - `isWorkingDay(date, holidays)`
  - `addWorkingDays(date, n, holidays)`
  - `workingDaysBetween(a, b, holidays)` (exclusive of `a`, inclusive of `b`)
  - `endOfWorkWeek(date)` → the Thursday of that work week (Fri/Sat map to the **next** Thursday)
  - `startOfWorkWeek(date)` → the Sunday of that work week (Fri/Sat map to the **next** Sunday)
  - `deadlineInstant(dueDate, dueTime?)` → a UTC instant for the date at `HH:mm` Bahrain time, defaulting to exactly 23:59:00

- **Railway cron runs in UTC.** One cron entry, every 5 minutes, runs `pnpm jobs:tick`. The tick decides what's due by checking business time and idempotency keys. Never schedule business logic with separate UTC cron expressions.
- Library: `date-fns` + `@date-fns/tz`. Tests freeze time with an injected clock.

The P0-03 helper API takes validated calendar strings (`YYYY-MM-DD`, years 0001–9999) and explicit holiday sets (`ReadonlySet<string>`). `addWorkingDays` accepts signed safe-integer offsets; zero returns the input date. `workingDaysBetween` accepts an ordered interval (`a <= b`), excludes `a` and includes `b`; reversed intervals are rejected as invalid API input. Holiday dates do not shift the Sunday/Thursday week anchors. Invalid dates, instants and times fail explicitly instead of being normalized silently. Rule services inject a `Clock`; only `systemClock.now()` reads the wall clock, and `fixedClock(Date)` copies its input/output instants.

---

## 2. Roles & permissions

| Capability | member | manager | executive | admin |
|---|---|---|---|---|
| See all non-private tasks & projects | ✅ | ✅ | ✅ | ✅ |
| See own private tasks | ✅ | ✅ | ✅ | ✅ |
| See others' private tasks | ❌ | ❌ | ❌ | ❌ (nobody, ever) |
| Create tasks, assign non-private tasks to anyone (via inbox) | ✅ | ✅ | ✅ | ✅ |
| Edit a task | owner, requester, creator | + any task | + any task | + any task |
| Comment on an accepted task | any visible task | any visible task | any visible task | any visible task |
| Ordinary lifecycle actions on accepted, visible tasks | owner, requester, creator | + any visible task | + any visible task | + any visible task |
| Approve / return an assigned review | assigned reviewer only | assigned reviewer only | assigned reviewer only | assigned reviewer only |
| Change non-private task owner directly (skip inbox) | ❌ | ✅ (receiver notified) | ✅ | ✅ |
| Make an existing public task private | creator who still owns it | creator who still owns it | creator who still owns it | creator who still owns it |
| Create projects | ✅ | ✅ | ✅ | ✅ |
| Edit/archive a project | project owner | ✅ | ✅ | ✅ |
| Delete an empty project | project owner | ✅ | ✅ | ✅ |
| Team view: who's working on what | ✅ | ✅ | ✅ | ✅ |
| Team view: others' overdue/blocked counts | ❌ (own only) | ✅ | ✅ | ✅ |
| Capture workload hint | own only | visible work | visible work | visible work |
| Overview dashboard | ❌ | ✅ | ✅ | ✅ |
| Personal stats of others | ❌ | ✅ | ✅ | ✅ |
| Make decisions in Weekly Review on others' tasks | ❌ | ✅ | ✅ | ✅ |
| Finish Weekly Review | ❌ | ✅ | ✅ | ✅ |
| Add files to a visible accepted shared task | ✅ | ✅ | ✅ | ✅ |
| Edit templates | ❌ | ✅ | ❌ | ✅ |
| Change personal preferences | own only | own only | own only | own only |
| Issue and cancel personal invitations | verified work account | verified work account | verified work account | verified work account |
| Users, roles, departments, holidays, thresholds, system | ❌ | ❌ | ❌ | ✅ |

- Mohamed: `admin` (admin includes all manager capabilities).
- Chairman: `executive`. Heads of BD and Marketing: `manager`. Everyone else: `member`.
- **Enforced on the server** in one place: `src/server/auth/permissions.ts` (`can(user, action, resource)`). Every query that returns tasks goes through a `visibleTasksWhere(user)` filter so private tasks can never leak through lists, search, counts or dashboards.
- Private tasks are excluded from **everyone else's** counts and charts, including managers'. They appear only in the owner's own views and own stats.
- D-55: private tasks are **personal/self-owned**. Creating a private task for another owner or reassigning it while private is not allowed. Assignment must never trigger automatic public conversion; any later sharing needs an explicit privacy decision. Owner-only visibility remains unchanged.
- D-58: making an existing public task private requires the actor to be **both its creator and its current owner**. Ownership or management rights alone do not permit hiding assigned work. An owner may explicitly make an existing private task public; assignment never performs that conversion automatically.
- D-54: lifecycle authority is separate from generic edit rights. The owner, requester, creator and management may perform ordinary state changes on accepted, visible tasks; only the assigned reviewer may approve or return a review. Management does not substitute for that reviewer automatically. The creator or requester may cancel a PENDING/DECLINED request through Drop with a reason.
- Preference updates derive their target from the current active actor. The presentation API accepts locale and theme. The settings API accepts the digest toggle and schedule and the two quiet-hour times. Profile identity and access remain server-controlled.
- D-80 personal invitations are single-use, expire after seven days, and can be canceled by their issuer. Redemption requires that the issuer is still an active verified Raedat employee. The passkey is bound to a new Member. Existing account addresses and Raedat work domains are reserved. The email records the intended recipient. Possession of the link grants enrollment, so staff share links directly with that person.
- Admin user writes preserve the account identity and history. A serializable transaction protects the last active administrator. Department names can change while their existing user and project references retain the same tag IDs.

---

## 3. Entities

Prisma schema sketch (Codex writes the real `prisma/schema.prisma` from this; names are binding, fields can gain technical columns).

```prisma
enum Role { MEMBER MANAGER EXECUTIVE ADMIN }
enum Locale { ar en }
enum ThemePref { SYSTEM LIGHT DARK }
enum ProjectType { STANDARD EVENT }
enum ProjectStatus { ACTIVE ARCHIVED }
enum TaskStatus { TODO IN_PROGRESS IN_REVIEW DONE DROPPED }
enum Acceptance { PENDING ACCEPTED DECLINED }
enum DeclineReason { NOT_MINE NO_CAPACITY NEED_INFO OTHER }
enum Priority { NORMAL HIGH URGENT }

model User {
  id            String   @id @default(cuid())
  microsoftOid  String?  @unique          // Entra object id for work accounts
  email         String   @unique
  nameEn        String
  nameAr        String?                  // optional Arabic display name for @mentions/UI
  avatarUrl     String?
  role          Role     @default(MEMBER)
  departmentId  String?
  locale        Locale   @default(en)
  theme         ThemePref @default(SYSTEM)
  notificationPrefs Json  @default("{}")  // per type: { push: bool, email: bool }
  digestEnabled Boolean  @default(true)
  digestTime    String   @default("07:30")
  quietStart    String   @default("19:00")
  quietEnd      String   @default("07:00")
  active        Boolean  @default(true)
  onboardedAt   DateTime?
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
}

model Department { id String @id @default(cuid()); slug String @unique; nameEn String; nameAr String }

model UserProfilePhoto {
  userId        String   @id
  photo         Bytes?                   // small normalized JPEG when available
  checkedAt     DateTime @db.Timestamptz(3)
  user          User     @relation(fields: [userId], references: [id], onDelete: Cascade)
}

model Project {
  id          String        @id @default(cuid())
  name        String
  description String?
  type        ProjectType   @default(STANDARD)
  eventDate   DateTime?     @db.Date
  ownerId     String
  status      ProjectStatus @default(ACTIVE)
  departments Department[]  // tags
  createdAt   DateTime      @default(now())
  updatedAt   DateTime      @updatedAt
}

model ProjectPin { userId String; projectId String; @@id([userId, projectId]) }

model Task {
  id             String      @id @default(cuid())
  title          String
  description    String?     // markdown subset
  projectId      String?
  ownerId        String      // the ONE accountable person
  creatorId      String      // who typed it
  requesterId    String      // who asked for it (defaults to creator)
  reviewerId     String?     // set when sent for review
  status         TaskStatus  @default(TODO)
  acceptance     Acceptance  @default(ACCEPTED)  // PENDING when owner != creator (see §5)
  declineReason  DeclineReason?
  declineNote    String?
  priority       Priority    @default(NORMAL)
  dueDate        DateTime?   @db.Date   // required once ACCEPTED (enforced in service layer)
  dueTime        String?     // "HH:mm" business time
  plannedDate    DateTime?   @db.Date   // owner planned it for this day (My Day)
  isPrivate      Boolean     @default(false)
  isBlocked      Boolean     @default(false)
  blockedReason  String?
  blockedSince   DateTime?
  rolloverCount  Int         @default(0)
  lastActivityAt DateTime    @default(now())  // any meaningful change or comment
  startedAt      DateTime?
  completedAt    DateTime?
  droppedAt      DateTime?
  dropReason     String?
  duplicateOfId  String?
  templateItemId String?
  recurrenceId   String?     // Phase 2
  sortKey        String?     // fractional index for manual ordering
  createdAt      DateTime    @default(now())
  updatedAt      DateTime    @updatedAt
  @@index([ownerId, status])
  @@index([projectId, status])
  @@index([dueDate])
}

model TaskHelper    { taskId String; userId String; @@id([taskId, userId]) }
model ChecklistItem { id String @id @default(cuid()); taskId String; text String; done Boolean @default(false); sortKey String }
model Comment       { id String @id @default(cuid()); taskId String; authorId String; body String; createdAt DateTime @default(now()); editedAt DateTime? }

model Activity {          // append-only audit log; powers timelines, stats, review
  id        String   @id @default(cuid())
  taskId    String?
  projectId String?
  actorId   String?        // null = system (rules engine)
  type      String         // see §8 activity types
  data      Json     @default("{}")
  createdAt DateTime @default(now())
  @@index([taskId, createdAt])
  @@index([type, createdAt])
}

model DayPlan { id String @id @default(cuid()); userId String; date DateTime @db.Date; plannedAt DateTime @default(now()); @@unique([userId, date]) }

model Notification {
  id        String   @id @default(cuid())
  userId    String
  type      String          // see §7
  taskId    String?
  projectId String?
  actorId   String?
  data      Json     @default("{}")
  dedupeKey String   @unique  // prevents duplicates from retried jobs
  pushedAt  DateTime?
  emailedAt DateTime?
  readAt    DateTime?
  createdAt DateTime @default(now())
  @@index([userId, readAt])
}

model PushSubscription { id String @id @default(cuid()); userId String; endpoint String @unique; p256dh String; auth String; userAgent String?; createdAt DateTime @default(now()); lastSuccessAt DateTime? }

model Holiday  { date DateTime @id @db.Date; nameEn String; nameAr String }
model Setting  { key String @id; value Json }   // rule thresholds, see §4

model Template     { id String @id @default(cuid()); nameEn String; nameAr String; description String?; createdById String; createdAt DateTime @default(now()) }
model TemplateItem { id String @id @default(cuid()); templateId String; title String; offsetDays Int; checklist Json @default("[]"); sortKey String }
// offsetDays is relative to the event date: -56 = 8 weeks before. Due date is snapped to the previous working day if it lands on a weekend/holiday.

model WeeklyReview { id String @id @default(cuid()); weekStart DateTime @unique @db.Date; facilitatorId String; startedAt DateTime @default(now()); completedAt DateTime? }
model WeeklySummary { weekStart DateTime @id @db.Date; publishedAt DateTime @db.Timestamptz(3); snapshot Json }

model JobRun { id String @id @default(cuid()); job String; runKey String @unique; startedAt DateTime @default(now()); finishedAt DateTime?; ok Boolean?; details Json? }

// Phase 2
model Attachment { id String @id @default(cuid()); taskId String; uploaderId String; fileName String; mime String; size Int; storageKey String; hasThumbnail Boolean @default(false); createdAt DateTime @default(now()) }
model Recurrence { id String @id @default(cuid()); ownerId String; projectId String?; sourceTaskId String?; title String; isPrivate Boolean @default(false); checklist Json @default("[]"); weekdays Int[]; everyNWeeks Int @default(1); nextDate DateTime @db.Date; active Boolean @default(true) }
model RecurrenceOccurrence { recurrenceId String; nominalDate DateTime @db.Date; dueDate DateTime @db.Date; taskId String; createdAt DateTime @default(now()); @@id([recurrenceId, nominalDate]); @@index([recurrenceId, dueDate]) }
```

P2-08 keeps upload receipts by actor, task, and request ID so retries cannot copy or restore a removed file. The attachment cleanup queue tracks provisional uploads and storage keys removed with an attachment or task.

P2-09 snapshots the title, owner, project, privacy and ordered checklist text when the owner sets up a weekly repeat from an accepted task. Each copy is a new accepted To Do task, with that person as its owner, creator and requester, and its checklist unchecked. The owner can adjust or stop the repeat from an accepted task they own in the series. Edits to the repeat interval keep the snapshot. Making the original task private also protects future copies, and changing one copy's privacy affects that copy. Making the original shared requires a separate repeat setup to share future copies.

The first copy is scheduled on an eligible selection after both today's Bahrain date and the current task's due date. Future scheduling follows the selected Sunday–Thursday days in each chosen interval of Sunday-based weeks. The job snaps each scheduled date to the previous workday if needed, looking ahead through the stretch of non-working days so a shifted task can appear on its earlier due day. Copies with the same snapped date share one task, with one receipt per scheduled date. Receipts survive task deletion and date edits. The daily job checkpoint, tasks, receipts and cursor changes commit together. Inactive owners and archived projects wait until available again. Stopping keeps the existing copies and their history. Deleting the last task in a series set up from Task Detail also stops its schedule.

### 3.1 Project service contract (P1-02, D-62/D-63)

- All active users may read and create projects. Creation defaults the owner to the current actor; an explicitly selected owner must be active. Project owner or management may edit, archive, restore or delete. Department tags reference existing departments; IDs form a set, duplicate IDs are invalid, and reordering the same set is not a change.
- Archive/restore changes project status without changing tasks, task workflow, history or stored pins. Existing tasks retain their normal permission/lifecycle rules; new task-to-project links reject archived projects. Pins belong to the current actor only, may be stored for archived projects, and appear in the active shell only while the project is active.
- Deletion requires **no tasks at all** (including private, PENDING, DECLINED and closed tasks), **no recurrence definitions** and **no unassigned event steps**. A non-empty project returns generic `CONFLICT`, without hidden-task counts or details. Historical Activity identifiers survive deletion. Archive remains available for projects with work/history.
- Project work, progress, health and task-derived People use **ACCEPTED** tasks only, combined with `visibleTasksWhere(actor)` using AND. Neither PENDING nor DECLINED work appears. People is the deduplicated project owner plus owners/helpers of visible accepted tasks; it is a derived display, not project membership or access control. Task-list filters do not change the project-wide visible metrics or People.
- S09 filters are department, project type and **Owned by me** (`mine` means project owner). S10 filters are task owner, overdue/current Bahrain work week/later, and blocked-only. Due filters select accepted open work; blocked-only selects blocked open work. Without these filters the accepted list includes closed history; the board's Done-last-seven-days limit does not apply to the list.
- Project Board uses the same visible accepted work and filters. Its Done column includes completions from the current Bahrain date and the preceding six calendar dates, up to the read time. Each move checks project membership and the expected source status in the same transaction as the regular task lifecycle command. Task review authority, work-in-progress confirmation, and Activity history follow the same rules as Task Detail.
- Basic STANDARD/EVENT type and nullable event-date metadata use the existing model. Countdown/timeline/template experiences remain P3-05; Board remains P1-09. No membership settings, schema change or scheduled metric job is introduced here.
- Services reload active actor/role and references inside a Serializable transaction, retrying the whole decision on serialization conflict (at most three attempts). Project changes and their append-only audit entry are atomic. Property/status no-ops return unchanged without an audit entry or timestamp reset. Project API DTOs expose calendar dates and ISO instants, never internal `searchText`.

---

## 4. Rule thresholds (Settings, admin-editable, these are defaults)

Storage implementation (P0-02): all instant fields use PostgreSQL `timestamptz(3)` and calendar dates use `date`. Task/Project add `searchText` with `pg_trgm` GIN indexes. The initial migration enables the extension; later services maintain normalized search content. Activity's nullable reference IDs are historical scalars without foreign keys (D-34), so creator-window task deletion cannot cascade-delete or rewrite audit records. All task/audit reads still require the service permission checks; no application read endpoints are introduced by the schema task.

| Key | Default | Meaning |
|---|---|---|
| `digest.time` | `07:30` | Morning digest (working days only) |
| `quiet.start` / `quiet.end` | `19:00` / `07:00` | No push in this window, weekends or holidays; held until `quiet.end` of next working day |
| `inbox.remindReceiverAfterWD` | 1 | Pending request reminder to receiver |
| `inbox.notifyRequesterAfterWD` | 2 | "Hasn't responded yet" to requester |
| `overdue.notifyRequesterAfterWD` | 2 | Tell requester the task is late |
| `overdue.escalateAfterWD` | 5 | Appears in management Exceptions |
| `stale.nudgeOwnerAfterWD` | 3 | "Still on this?" for In Progress with no activity |
| `stale.notifyRequesterAfterWD` | 5 | Tell requester it may be stuck |
| `review.remindReviewerAfterWD` | 1 | In Review waiting reminder |
| `wip.softLimit` | 3 | Warning when starting a 4th In Progress task |
| `workload.softLimit` | 6 | Tasks due this week (incl. overdue) per person above which they show in Needs attention and the workload chart's dashed line |
| `rollover.decisionThreshold` | 3 | Rolled over this many times → "Needs decision" |
| `plan.cardHideAt` | `12:00` | Plan-your-day card disappears |
| `summary.autoSendAt` | Sunday `12:00` | Weekly summary if no review was completed |
| `undo.windowSeconds` | 5 | Undo toasts |
| `delete.creatorWindowMinutes` | 10 | Creator may hard-delete a task within this window; afterwards only Drop |

`WD` = working days, computed with §1 helpers.

---

## 5. Task lifecycle

### 5.1 Statuses

```
            ┌────────── Return with changes ──────────┐
            ▼                                          │
  TODO ──► IN_PROGRESS ──► IN_REVIEW ──► (Approve) ──► DONE
   │            │                                        │
   └────────────┴──────────── Done (direct) ─────────────┘
   any open status ──► DROPPED (reason required)
   DONE / DROPPED ──► Reopen ──► TODO
  Blocked = flag on any open status (TODO, IN_PROGRESS, IN_REVIEW)
```

- **Open** statuses: TODO, IN_PROGRESS, IN_REVIEW. **Closed:** DONE, DROPPED.
- D-54 work actions — Start, Done, Send for review and Block — require `acceptance = ACCEPTED`, in addition to their state and permission checks. Ordinary lifecycle actions are available to the owner, requester, creator and management only on tasks they may see. Approve/Return additionally require the actor to be the assigned reviewer; generic edit rights do not grant review authority.
- `startedAt` set on first entry to IN_PROGRESS. `completedAt` set on DONE (cleared on reopen). `droppedAt` + `dropReason` on DROPPED.
- **Done direct** from TODO is allowed (small tasks).
- **Send for review** requires `reviewerId` (default = requester if requester ≠ owner, else the user picks).
- **Return with changes** requires a comment; status → IN_PROGRESS.
- Setting **Blocked** requires `blockedReason`; sets `blockedSince`. Unblocking clears both and logs the blocked duration in Activity.
- Closing a task (DONE/DROPPED) clears `isBlocked` and `plannedDate` if in the future.
- Any status change, edit, comment, checklist tick → `lastActivityAt = now`.

### 5.2 Acceptance (inbox)

- When `ownerId ≠ creatorId` and the creator is not a manager/executive/admin using "assign directly": `acceptance = PENDING`, `dueDate` holds the **suggested** date (may be null).
- Decision D-40: managers, executives and admins share the same explicit "assign directly" permission. Ordinary capture remains an Inbox request for every role; direct assignment requires a due date, notifies the receiver and appears ACCEPTED. Pending executive requests retain their marker and first-in-Inbox ordering.
- **Accept:** requires a `dueDate` (pre-filled with suggestion or `endOfWorkWeek(today)`); `acceptance = ACCEPTED`; notify requester.
- **Decline:** requires `declineReason` (+ note if OTHER); `acceptance = DECLINED`; task returns to the requester's *Sent by me* tab where they can **reassign** (new PENDING to another person), **do it myself** (owner = requester, ACCEPTED), or **drop**.
- **Merge:** pick any visible, open, accepted shared task under D-69. This request becomes DROPPED with `duplicateOfId` and the requester becomes a helper on the target. Ordinary edit permission on the target still applies to other changes.
- **Ask:** adds a comment; stays PENDING; notify requester.
- D-54: the creator or requester may cancel a PENDING or DECLINED request by dropping it with a reason. This cancellation does not accept the request or permit work before acceptance.
- PENDING tasks do **not** appear in the receiver's My Day, Team view counts, overdue rules, rollover, or stats. The Inbox handles the request. The requester can also check its state in My requests.

P1-04 reads open pending requests for the receiver and sent requests for their requester or creator. The sender can see a recorded acceptance date, decline reason, merge, cancellation, or clarification thread. Only the receiver can answer an open pending request. After a question, the requester can reply while the request remains pending. Reassignment preserves the task and history, clears its decline fields, and creates a new pending assignment to another active person. Only a question from the current assignment enables Reply. Taking a declined request requires a due date and makes the requester its owner. Cancellation retains the original acceptance value and ends the request as DROPPED.

My requests shows the active account’s visible requests, including closed and merged work. Ordinary self-created tasks stay in All my tasks. A request returned to its requester remains in My requests if its Inbox acceptance or owner history shows that it was previously requested. Accepted rows show their current stage and blocked state. Other rows use the same outcomes as Inbox.

Request actions and their audit entries commit together. Clarifications append comments with an assignment counter in the activity metadata so a previous assignment cannot enable replies in a later one. Inbox counts exclude closed pending rows. Request outcomes are visible in the Inbox, with notification delivery scheduled for P1-10 and later.

### 5.3 Self-created tasks
- `ownerId = creatorId` → ACCEPTED immediately. If no date given: `dueDate = endOfWorkWeek(today)`.

### 5.4 Planning (My Day)
- Planning sets `plannedDate = today` on chosen tasks and creates `DayPlan(userId, today)`.
- A handover clears the previous owner's planned date in the same transaction so the recipient can choose their own plan. Team checks the latest dated planning event, when available, to exclude older handovers that still carry the previous owner's selection.
- D-74: an overdue Today choice preserves the original due date and time and includes the task in the draft. Start my day applies all overdue decisions and planning selections in one transaction. An overdue task planned today keeps its original deadline and appears in Overdue with a Planned today label.
- The prompt appears on a Bahrain working morning before `plan.cardHideAt` and before that person has saved a plan. An open draft for the same date can finish after the cutoff. A stale task revision or a competing plan requires fresh context before another save. Exact retries are idempotent.
- D-70 and D-120: Today includes open owned work in progress, planned for today, or due today. Review and Overdue take precedence. Upcoming includes the remaining open owned tasks, regardless of deadline. Show accepted work only, and restrict private work to its owner.
- Starting work changes its status and keeps the saved deadline and `plannedDate`. An unfinished task with a past plan is grouped by its current status and deadline.
- "You usually finish N": the median count of completed self-owned tasks over up to 20 fully elapsed Bahrain working days after onboarding, including working days with zero completions. Weekends, holidays and the current day are excluded. The forecast is hidden until there are 10 working days of history.

**Team (D-75).** Select accepted shared work before projecting task rows, counts, or directory order. The viewer can see counts for themselves and, if they are a manager, executive or admin, for others. Today's count is the number of shared tasks currently in the person's declared Bahrain plan. The completed count is the subset completed during that Bahrain date. Count blocked and overdue among open shared work. Management can see people with any shared blocker first. All members' directory order is alphabetical so ranking does not disclose hidden indicators.

The Team person page puts each task in the first matching section: current in-progress work, declared plan for today, or remaining open work with a due date between today and the end of the Bahrain work week. Keep the planned-today label on in-progress work already in that plan. The current-start label uses the most recent status change into In Progress, with first start as a fallback for older tasks.

### 5.5 WIP soft limit
- Starting a task when the owner already has `wip.softLimit` tasks IN_PROGRESS shows a non-blocking prompt: "You have 3 tasks in progress. Start this one anyway?" with options *Start anyway* · *Pause one* (pick one to move back to TODO).

The API returns `WIP_LIMIT`/409 on START without writes and permits a `startAnyway: true` retry after ordinary authorization. The count includes visible ACCEPTED IN_PROGRESS work for the task owner. The response contains the machine code and message key. RETURN has no WIP confirmation gate.

**Pause one** lists the visible accepted tasks with the same owner that the current person can pause. The selected task moves back to To Do and the new one starts in one transaction. Both use the normal lifecycle checks and history. This replacement works when the owner's existing workload is already above the threshold because it keeps the number of tasks in progress steady. The picker reads only task IDs and titles through the actor-bound status route.

### 5.6 Lifecycle command contract (P1-01b, D-61)

`POST /api/tasks/:taskId/status` accepts a strict command union; arbitrary status/acceptance/timestamp writes remain forbidden. Every action requires ACCEPTED work and ordinary lifecycle authority except the sender-only PENDING/DECLINED DROP cancellation. APPROVE/RETURN require the selected reviewer instead of generic edit authority; private visibility always applies.

| Action | Allowed source → target | Extra input |
| --- | --- | --- |
| START | TODO → IN_PROGRESS | `startAnyway` defaults to false |
| PAUSE | IN_PROGRESS → TODO | — |
| COMPLETE | TODO / IN_PROGRESS → DONE | — |
| SEND_FOR_REVIEW | IN_PROGRESS → IN_REVIEW | Optional `reviewerId`; otherwise requester only when requester ≠ owner. Resolved reviewer must be active and able to read the task. |
| APPROVE | IN_REVIEW → DONE | — |
| RETURN | IN_REVIEW → IN_PROGRESS | Nonblank `comment`, preserving Markdown |
| DROP | Any open status → DROPPED | Nonblank trimmed `reason` |
| REOPEN | DONE / DROPPED → TODO | — |

`POST /api/tasks/:taskId/block` accepts `{ action: "BLOCK", reason, mentionIds? }` or `{ action: "UNBLOCK" }` for accepted open work under ordinary lifecycle authority. BLOCK requires a currently clear flag. UNBLOCK requires a currently set flag. The server resolves selected mention IDs against active people who can read the task and appends them with the BLOCKED event. Repeated commands return CONFLICT/409 without resetting timestamps or adding audit. Reopen requires an accepted task.

START/RETURN initialize `startedAt` only when absent. Reopen clears completion/drop fields and preserves first-start history. Closing clears blocked flag/reason/since and only a future Bahrain-calendar `plannedDate`; the primary event records `clearedPlannedDate` when applicable. An automatic unblock adds UNBLOCKED `{ durationMs, byClosing: true }`. Unblocking or closing a blocked task with missing, invalid or future `blockedSince` conflicts; zero elapsed duration is valid.

Task changes, RETURN Comment/COMMENTED reference and Activity entries commit together using the injected clock. STATUS_CHANGED records from/to/action; DROP and REOPEN use DROPPED and REOPENED. DONE events retain `{ ownerId, dueDate, dueTime, deadlineAt }` under `completion` for §9's deadline-at-completion metrics. BLOCKED/DROPPED retain their business reason in audit history after current fields are cleared; task titles/descriptions are not copied. RETURN's full body is stored in Comment, with only its identifier in COMMENTED Activity. These are technical API/audit details of the existing rules, not new UI or notification delivery.

**Task detail (P1-06).** `GET /api/tasks/:taskId/detail` returns visible accepted work, ordered checklist items, display names and a timeline of comments and selected system events. Inbox clarification comments remain in the request history. Former participants can appear in history. Mutable choices use active people and projects. Checklist add, toggle and reorder require task edit permission and append CHECKLIST_CHANGED with the injected clock. Reorder validates the current item IDs and writes their order atomically. Comment POST requires visibility and appends the Comment and its Activity reference atomically with deduplicated MENTIONED notifications for selected active recipients who can see the task. A person never receives a notification for mentioning themselves. Other notification delivery follows P1-10 and later milestones.

---

## 6. One-line capture parser

Pure function `parseCapture(input, ctx) → { title, ownerId, projectId?, dueDate?, dueTime?, priority, tokens[], warnings[], needsResolution }` in `src/lib/capture/`. Deterministic, no network, no AI. `ctx` = `{ today (business date), now (explicit instant), currentUserId, users[], projects[], holidays (date set), locale }`. `today` must agree with `now` in `Asia/Bahrain`; the parser never reads the wall clock. Both languages are recognized in either locale. Every token returns a half-open UTF-16 source span (`start`, `end`) and exact original `text`, so the UI can use `input.slice(start, end)` to render chips and un-parse them.

### 6.1 Normalization (before matching; title keeps original text)
- Arabic-Indic digits `٠-٩` and Persian digits `۰-۹` → `0-9`.
- Remove tatweel `ـ`; normalize `أ إ آ` → `ا`, `ى` → `ي`, `ة` → `ه` **for matching only**.
- Case-insensitive for Latin.
- Arabic vowel marks are ignored for matching, including the tanween in `غداً`; source text and its spans keep those marks.

### 6.2 Tokens

| Token | Syntax | Notes |
|---|---|---|
| Person | `@name` | Matches user `nameEn` first name, full name, or `nameAr`, prefix match. Autocomplete in UI resolves ambiguity; the parser returns candidates if ambiguous. |
| Project | `#name` | Matches active project name prefix (spaces allowed via autocomplete; typed form uses `#Gala` or `#Gala_2026`). |
| Priority | `!` → HIGH, `!!` → URGENT | Standalone token only (surrounded by spaces or line ends). |
| Date | see 6.3 | Only the **last** date expression in the line is parsed; earlier ones stay in the title. |
| Time | see 6.4 | Only if attached to/near the parsed date or standalone at the end. |

Person and project prefixes return candidate IDs without selecting among ambiguous matches. D-51 records the user's choice for multiple different people/projects: keep their original text, return unresolved choices and require selection before saving. `needsResolution` is true for unknown or ambiguous references; `ownerId` retains the ordinary self default until a person is resolved, not permission to save an unresolved request. Repeating references that all uniquely identify the same entity does not introduce a conflict. Inactive users and archived projects are not candidates. Full names with spaces use the longest matching prefix; underscores also represent spaces.

D-52 records the user's choice for multiple priority markers: use the highest priority present, so both `! !!` and `!! !` mean URGENT. Each recognized marker retains its own source span.

### 6.3 Date expressions (English | Arabic)

| Meaning | English | Arabic |
|---|---|---|
| today | `today`, `tod` | `اليوم` |
| tomorrow | `tomorrow`, `tmrw`, `tmr` | `بكرة`, `بكره`, `غدا`, `غداً`, `باچر`* |
| day after tomorrow | `day after tomorrow` | `بعد بكرة`, `بعد غد` |
| weekday | `sunday`/`sun` … `saturday`/`sat` | `الأحد`, `الاثنين`/`الإثنين`, `الثلاثاء`, `الأربعاء`, `الخميس`, `الجمعة`, `السبت` (with or without `يوم`) |
| next weekday | `next thursday` | `الخميس الجاي`, `الخميس القادم` |
| end of week | `eow`, `end of week`, `this week` | `آخر الأسبوع`, `نهاية الأسبوع`, `هالأسبوع` |
| next week | `next week` | `الأسبوع الجاي`, `الأسبوع القادم` |
| in N days | `in 3 days`, `in 2d` | `بعد 3 أيام`, `بعد يومين` |
| in N weeks | `in 2 weeks`, `in 2w` | `بعد أسبوعين`, `بعد 3 أسابيع` |
| explicit | `29/10`, `29-10`, `29/10/2026`, `29 oct`, `oct 29` | `29/10`, `29 أكتوبر`, `29 اكتوبر`, `29 تشرين الأول` |

\* Gulf colloquial variants are welcome; the team adds more to the word list in `src/lib/capture/lexicon.ts`.

Resolution rules:
- **Weekday** = the next occurrence **including today** (on a Thursday, "Thursday" = today). "next thursday" = the occurrence in the next work week.
- **end of week** = `endOfWorkWeek(today)`. **next week** = the first Sunday strictly after today (from Wednesday 28 Oct → Sunday 1 Nov; from Friday 30 Oct → Sunday 1 Nov; from Sunday 1 Nov → Sunday 8 Nov).
- **Explicit day/month without year**: the next occurrence on or after today (Dec typed in January means this year's December; a past date this year rolls to next year).
- **Day/month order is always day-first** (`29/10` = 29 October).
- If the resolved date is a weekend or holiday, keep it but show a warning chip ("Friday · weekend").

### 6.4 Time expressions
- `4pm`, `4:30pm`, `16:00`, `at 4`, `الساعة 4`, `4 العصر`, `9 الصبح`, `٤ المساء`.
- Hour without am/pm or Arabic period word: 1–6 → PM, 7–11 → AM, 12 → PM (office-hours heuristic).
- A time without a date means **today** if still in the future, otherwise the next working day.
- Time proximity means directly before/after the selected date with only whitespace, separator punctuation or other capture metadata between, or at the meaningful end of the line. The last eligible time is used; earlier times remain in the title. Bare numbers without a colon, period word or `at`/`الساعة` introducer remain ordinary text. Invalid dates/times are not normalized into a different value.

### 6.5 Defaults after parsing
- No person → owner = me. No date → me: `endOfWorkWeek(today)`; someone else: none (they set it on accept). No project → none. No priority → NORMAL.
- Title = input with recognized tokens removed, collapsed whitespace, trimmed trailing punctuation. Title may not be empty: if empty, use the raw input.
- The golden input `!` is an explicit exception: it remains raw title text with NORMAL priority. Empty or whitespace-only input still requires validation by the later capture UI/task service; the parser does not invent a title or save a task.
- Date warnings are machine codes (`weekend`, `holiday`) with their calendar date. They may coexist and never move an explicitly resolved date. All unresolved tokens retain `removed: false`; resolved metadata has `removed: true`. Default fields have no invented source token.
- URL contents are literal text: fragments such as `https://example.com/#Gala`, query values and trailing URL punctuation are preserved, not interpreted as capture fields. Lexical boundaries also prevent matching pieces of ordinary words or email addresses.

### 6.6 Golden examples (become unit tests verbatim)

Reference: today = **Wednesday 28 Oct 2026**, users include Sara (nameAr سارة) and Ali (علي), project "Gala 2026" (`#gala`), no holidays that week.

| Input | Title | Owner | Project | Due | Time | Priority |
|---|---|---|---|---|---|---|
| `Prepare Q1 report thursday` | Prepare Q1 report | me | – | Thu 29 Oct | – | Normal |
| `Sponsor list @Sara #gala tomorrow !` | Sponsor list | Sara (PENDING) | Gala 2026 | Thu 29 Oct | – | High |
| `Call venue 4pm` | Call venue | me | – | Wed 28 Oct | 16:00 | Normal |
| `Fix login bug !!` | Fix login bug | me | – | Thu 29 Oct (eow) | – | Urgent |
| `Review Sunday plan next week` | Review Sunday plan | me | – | Sun 1 Nov | – | Normal |
| `Book hall 15/12` | Book hall | me | – | Tue 15 Dec | – | Normal |
| `Post on Instagram in 3 days` | Post on Instagram | me | – | Sat 31 Oct (+ weekend warning) | – | Normal |
| `تصميم الدعوة @سارة الخميس` | تصميم الدعوة | Sara (PENDING) | – | Thu 29 Oct | – | Normal |
| `مراجعة العقد بكرة الساعة 10` | مراجعة العقد | me | – | Thu 29 Oct | 10:00 | Normal |
| `اجتماع مع الرعاة الأسبوع الجاي !` | اجتماع مع الرعاة | me | – | Sun 1 Nov | – | High |
| `تقرير المبيعات بعد يومين #gala` | تقرير المبيعات | me | Gala 2026 | Fri 30 Oct (+ weekend warning) | – | Normal |
| `رفع التصاميم ٢٩/١٠` | رفع التصاميم | me | – | Thu 29 Oct | – | Normal |
| `Thursday event planning tomorrow` | Thursday event planning | me | – | Thu 29 Oct | – | Normal |
| `!` | ! | me | – | Thu 29 Oct | – | Normal |
| `Email @Unknown about budget` | Email @Unknown about budget | me (person chip shows "Pick person") | – | Thu 29 Oct | – | Normal |

### 6.7 Capture context, workload and creation contract (P1-03a, D-66/D-67)

- The authenticated capture context is a minimal uncached DTO: server-derived actor ID, explicit current instant/business date, active people IDs/bilingual names, active project IDs/names/status, holiday calendar dates and the configured Undo interval (default five seconds). Include only an authorized person's aggregate load, never task titles/descriptions, task rows, email, Microsoft identifiers or unrelated user/profile fields. The service reloads the active actor/role; submitted identity/role cannot select or enlarge access.
- **D-66:** members see only their own numeric workload; manager/executive/admin may see others' permitted workload. A count is open ACCEPTED work (`TODO`, `IN_PROGRESS`, `IN_REVIEW`) for that person whose due date is in the current Bahrain work week **OR** whose effective deadline is overdue. Count a task once when both predicates match. Apply `visibleTasksWhere(actor)` with AND before deriving counts; another owner's private task never contributes, including for management. PENDING/DECLINED/closed work is excluded. Unauthorized hints are absent/unavailable, not zero, and do not prevent choosing the person.
- Keep `parseCapture` pure. The draft adapter must preserve source-span literal corrections, selected IDs for duplicate names and unresolved choices under D-51/D-52. Ordinary capture remains PENDING when assigning to another person for every role (D-40); the existing direct-assignment API does not add an S04 control. Requested by changes the requester, not creator/ownership. D-55 personal-only privacy remains enforced.
- Strict task create accepts optional **`checklist: string[]`**. Validate nonblank item texts; omission/empty list creates no items. Preserve supplied order through fixed-rank ChecklistItem sort keys. Create Task, all checklist rows and append-only Activity atomically, rolling back all three on child/audit failure. Reuse existing columns/model; the response remains the existing TaskDto. Checklist content is not copied into Activity/logging. Later checklist editing/reordering remains P1-06.
- **D-67 phase boundary:** P1-03 retains unsaved local draft state while the app/composer remains open and refuses offline save with a reconnect explanation. It does not queue captures, silently replay them or promise sync; durable offline queuing/replay belongs to P2-06. This scopes the version-level J2/universal-state queue wording according to the owner's existing milestone-order instruction. Saving/routing a requester or Inbox task does not claim delivery through later notification milestones.
- P1-03a supplies the context/create/pure-state foundation; P1-03b supplies the real one-input desktop/phone composer, cache reconciliation, focus and J2/Undo checks. The five-second UI Undo uses the acknowledged task ID and existing authorized deletion API; it does not change the creator deletion window or audit retention.

### 6.8 Offline capture

- Store the prepared task and the original capture instant in a device queue scoped by account. Persist the original draft separately for correction. A replay uses the saved due date and selected IDs. Parsing relative dates again would move deadlines when a task syncs later.
- `POST /api/tasks` accepts a Capture ID, original instant and expected account together. The authenticated actor must still match. The server records the receipt, task, checklist, activity and notices in one transaction. An identical retry reads the current authorized task or acknowledges that it is unavailable. The receipt survives task deletion. Reusing an ID with different data returns a conflict.
- The saved capture instant is provenance. The server clock still controls creation, notifications, deadlines that the server must default, and the Undo window. A rejected person or project choice remains saved for review.

---

## 7. Notifications

Channels: **in-app** for task notifications and the daily digest, **push** for the installed web app or browser (respects quiet hours). Digest reminder preferences control whether and when a daily tray entry appears. My Day always offers the digest on demand.

| Type | Trigger | Recipient | Default channels | Batching / dedupe key |
|---|---|---|---|---|
| `REQUEST_RECEIVED` | Task created PENDING or request reassigned through Inbox | new owner | in-app, push | once per task, request cycle and recipient; template batch apply = one per person: `req:{batchId}:{userId}` |
| `REQUEST_ANSWERED` | Accepted / declined / merged / question | requester | in-app, push | `ans:{taskId}:{acceptance}:{n}` |
| `DIRECT_ASSIGNED` | Accepted task assigned directly or handed to a new owner | new owner | in-app | once per assignment event and recipient |
| `VERBAL_REQUEST_RECEIPT` | A person captures accepted work for themselves on behalf of someone else | requester | in-app, push | once per task and requester |
| `REQUEST_WAITING` | PENDING ≥ `inbox.remindReceiverAfterWD` since creation or latest reassignment | owner | wait shown on the existing digest row | daily |
| `REQUEST_NO_RESPONSE` | PENDING ≥ `inbox.notifyRequesterAfterWD` | requester | in-app, push | once per task |
| `DAILY_DIGEST` | recipient's `digestTime` on working days, only when there is something to show | each eligible user | in-app | `digest:in-app:{userId}:{date}` |
| `DUE_SOON` | 1 h before `dueTime` | owner | push | once |
| `OVERDUE_REQUESTER` | Overdue ≥ `overdue.notifyRequesterAfterWD`, requester ≠ owner | requester | in-app, push | once per task per due date |
| `ESCALATED` | Overdue ≥ `overdue.escalateAfterWD` | managers, executive, admin | in-app only (+ weekly summary) | once per task per due date |
| `BLOCKED` | Task flagged blocked | requester, @mentioned in reason, project owner | in-app, push | per block event |
| `UNBLOCKED` | Unblocked | those notified of the block | in-app | per event |
| `REVIEW_REQUESTED` | Sent for review | reviewer | in-app, push | per event |
| `REVIEW_WAITING` | In Review ≥ `review.remindReviewerAfterWD` since most recent submission for review | reviewer | wait shown on the existing digest row | daily |
| `REVIEW_RESULT` | Approved / returned | owner | in-app, push | per event |
| `TASK_DONE` | Done, requester ≠ owner | requester | in-app (push off by default) | per event |
| `MENTIONED` | @mention in comment | mentioned user | in-app, push | per comment |
| `COMMENT` | Comment on task you own/requested/help | those users except author | in-app | per comment |
| `STALE_NUDGE` | IN_PROGRESS, no activity ≥ `stale.nudgeOwnerAfterWD` | owner | push with actions: *Still on it* · *Blocked* · *Done* | once per stale period |
| `STALE_REQUESTER` | No activity ≥ `stale.notifyRequesterAfterWD` | requester | in-app | once per stale period |
| `WEEKLY_SUMMARY` | Review completed, or `summary.autoSendAt` | managers, executive, admin | email | `summary:{weekStart}` |

Rules:
- **Never notify the actor about their own action.**
- **Quiet hours, weekends and holidays:** push is held until `quiet.end` on the next eligible Bahrain working day. Equal start and end times remove the quiet window on working days. The digest reminder appears only on Bahrain working days.
- **One digest a day, max.** If a user would get more than 5 pushes in an hour, extra pushes collapse into one "You have 6 updates" push.
- **Dedupe** via `Notification.dedupeKey` (unique). Jobs can retry safely.
- **In-app history (D-77).** Task actions persist their notices in the same transaction as the change. An explicit mention takes the place of the general comment notice for that person. Unblock notices use the recipients recorded for the corresponding block and check current access again. Notice metadata carries event identifiers, dates and outcomes. Titles come from the currently visible task, and comments and reasons are read at their source.
- The feed, unread badge and read actions all apply current task visibility and recipient scope. Deleted tasks and tasks that have become private to another person leave the feed and count. Staff open pending requests in Inbox, answers in their sent requests or Task Detail, and other updates in Task Detail.
- Push payload never contains private task details on the lock screen if the task is private ("You have an update on a private task").
- Only an active recipient with a registered device can receive push. Mahamm rechecks current access before delivery. New devices receive updates created since their registration. Signing out disconnects notifications on that device. Removing a registration invalidates signed actions issued to it.
- The scheduler checks timed deadlines every five minutes and queues one reminder per owner and deadline within the final hour. It drops a held reminder once that deadline passes or the assignment or deadline changes.
- The sixth shared push within an hour is a same-recipient summary. Further shared pushes in that window stay in Mahamm. Private push notices never contribute to shared delivery totals or administrator failure counts.

### 7.1 Daily digest in Mahamm

My Day shows a live digest in the user's language and direction. It includes nonempty sections for New requests, Waiting for your review, Overdue, Due today, and Rolled over this week on Sundays. Show up to ten distinct task links and a count of any additional tasks. Request links open the relevant Inbox entry. Accepted task links open Task Detail.

Use the current recipient's Inbox and task permissions. Digest counts and items cover shared work only. A person sees their own private tasks in the usual My Day sections. List a task once in the first applicable digest section. Sunday's rollover count includes currently open work that rolled over since Friday, even when its title already appears earlier.

D-92: Pending requests and reviews still appear as soon as they arrive. At the configured working-day threshold, their existing row shows the wait. The clock restarts on request reassignment or a new submission for review. Edits and comments leave it intact. Use the creation date when the relevant audit event is absent. The requester's no-response notice uses the same request clock and is deduplicated once per task.

At the configured time on a Bahrain working day, the scheduler checks once per eligible recipient and date. An empty digest creates no notification. The check and its generic recipient-only notification commit together. The notification stores no task details and opens a fresh digest on My Day. A failed check can retry. The live digest can show new work at any time, even with reminders turned off.

### Stale work reminders

The morning check measures the current period of accepted In Progress work from its last activity using the Bahrain working calendar. At the owner threshold, queue a push when the phone transport is available. At the requester threshold, record an in-app notice for shared work. Each is deduplicated per task, recipient and activity period. Appending the nudge audit preserves the activity clock so the requester threshold can still be reached. Nudges about private work go only to the owner with generic lock-screen text.

Still on it refreshes the task's activity date and records the owner’s action. Done follows the normal completion rules. A valid token can be used once while the active owner and the recorded work period still match. A Blocked action opens the task's reason form. When the browser limits notification actions, the notification itself opens Task Detail, where the owner can enter a reason.

### 7.2 Weekly summary (template-generated, inside Mahamm)
Open from Team Overview or the weekly notice. Show the completed Bahrain workweek in the heading.
1. Four numbers: done, on-time rate, late now, blocked now (with ▲/▼ vs previous week, in words).
2. **Needs attention** (max 7): same rules as the Overview list (§9 *Needs attention*).
3. **Decisions made in review** (if a review ran).
4. **Upcoming events (30 days)**: name, date, progress %, health.
5. **Highlights**: count of tasks done per project (top 5).
Link: "Open overview".

Count completions from the preceding Sunday through Thursday, with on-time rate over the last four completed workweeks. Compare done with the preceding workweek and on-time rate with the preceding four-week window in percentage points. Compare late and blocked work with the preceding published summary when available.

The published record keeps references and numeric inputs from shared, accepted work without copying task text. Recheck active management permissions and shared, accepted task access on every read, including all metric and comparison contributors. Reuse Overview's attention priorities and event health rules. The notice carries the week only.

---

## 8. Rules engine (scheduled jobs)

One entry point: `pnpm jobs:tick` (Railway cron `*/5 * * * *`). Each job checks whether it is due in business time and uses `JobRun.runKey` for idempotency. All jobs must be safe to run twice.

| Job | When (business time) | runKey | Does |
|---|---|---|---|
| `digest` | each tick; per enabled user when local time ≥ their `digestTime` on a working day | `digest:in-app:{userId}:{date}` | Adds one in-app reminder if the live digest is nonempty |
| `deliverHeldPush` | each tick after `quiet.end` on working days | per notification | Sends held pushes |
| `overdue` | 07:00 working days | `overdue:{date}` | Requester notifications and management escalations on shared, accepted, open tasks. Append one escalation event per task and due date. |
| `stale` | 07:00 working days | `stale:{date}` | Check activity periods and record eligible owner nudges and requester notices. |
| `inbox` | 07:00 working days | `inbox:{date}` | Waiting/no-response notifications |
| `review` | 07:00 working days | `reviewwait:{date}` | Check review waits. The single digest reminder leads to the current wait on the review row. |
| `dueSoon` | each tick | `duesoon:{taskId}:{dueDate}` | 1-hour warnings |
| `rollover` | Friday 00:05 (after the work week ends) | `rollover:{thursdayDate}` | For each ACCEPTED open task with `dueDate ≤ that Thursday`: `rolloverCount += 1`, Activity `ROLLED_OVER` |
| `weeklySummary` | after review completed, or Sunday 12:00 Bahrain by default | `summary:{weekStart}` | Publishes the report and one in-app notice per eligible recipient in the same transaction |
| `recurrence` (Phase 2) | 00:10 daily | `recur:{date}` | Creates due recurring tasks |
| `cleanup` | 03:00 daily | `cleanup:{date}` | Expire dead push subscriptions (410 Gone), prune old JobRuns (90 days) |

Overdue requires that the effective deadline has passed before calculating working days late. The morning jobs checkpoint their successful run together with any notices and appended activity. These notices appear in Mahamm. Phone delivery starts with P2-05.

The rollover window starts at 00:05 Bahrain time on Friday and runs through that Friday. The preceding calendar Thursday anchors the week, including holiday weeks. The count increment, system Activity `{count, weekEnd}`, and successful checkpoint commit together. A private task carries its counter and activity in the owner's authorized views. Scheduler totals and the Sunday digest count shared work.

**Activity types** (append-only): `CREATED`, `UPDATED`, `DELETED`, `ACCEPTED`, `DECLINED`, `MERGED`, `STATUS_CHANGED`, `BLOCKED`, `UNBLOCKED`, `DUE_CHANGED`, `OWNER_CHANGED`, `PLANNED`, `ROLLED_OVER`, `ESCALATED`, `STALE_NUDGED`, `COMMENTED`, `CHECKLIST_CHANGED`, `DECIDED_IN_REVIEW`, `REOPENED`, `DROPPED`, `PRIVACY_CHANGED`, `PROJECT_CREATED`, `PROJECT_UPDATED`, `PROJECT_ARCHIVED`, `PROJECT_RESTORED`, `PROJECT_DELETED`.

D-60 supplies the technical event names for the existing edit/deletion audit requirement. `UPDATED` identifies changed properties without copying task titles or descriptions into audit data. `DELETED` retains the historical task identifier when creator-window deletion occurs. The task mutation and its new Activity entries belong to one transaction and use the injected clock; previous Activity rows remain untouched.

D-63 supplies project event names for create/update/archive/restore/delete. Their data records changed field names, not copies of project/task names or descriptions. Each project mutation and audit append commits or rolls back together. Personal pin changes do not create project Activity.

---

## 9. Derived states & metrics

All metrics exclude private tasks unless the viewer is the owner, and exclude PENDING tasks.

| Name | Definition |
|---|---|
| **Overdue** | open, ACCEPTED, effective deadline < now |
| **Days late** | `workingDaysBetween(dueDate, today)` |
| **Due this week** | open, ACCEPTED, `dueDate` within current work week |
| **Stale** | IN_PROGRESS and `workingDaysBetween(lastActivityAt, today) ≥ stale.nudgeOwnerAfterWD` |
| **Needs decision** | accepted and open, with either `rolloverCount ≥ rollover.decisionThreshold` or a passed effective deadline and `workingDaysBetween(dueDate, today) ≥ overdue.escalateAfterWD` |
| **Done this week** | `completedAt` within current work week |
| **On-time rate (4 weeks)** | tasks completed in last 4 work weeks with `completedAt ≤ effective deadline` ÷ all completed in that period (deadline = due date as it was at completion) |
| **Avg start→done** | mean working days from `startedAt` to `completedAt`, last 30 days |
| **Workload this week** | per person: count of open ACCEPTED tasks due this week + overdue |
| **Project progress** | visible ACCEPTED DONE ÷ visible ACCEPTED non-dropped tasks; ratio 0 when the denominator is empty. Open count is visible ACCEPTED TODO/IN_PROGRESS/IN_REVIEW. |
| **Needs attention** (Overview + weekly summary) | Ordered: escalated tasks (overdue ≥ `overdue.escalateAfterWD`), tasks with `rolloverCount ≥ rollover.decisionThreshold`, tasks blocked ≥ 2 working days, people whose workload this week > `workload.softLimit`, event projects *At risk* or *Off track*. Each row has a plain-language reason. |
| **Project health** | Over visible ACCEPTED work: _Off track_ if any open task overdue ≥ `overdue.escalateAfterWD`, or ≥ 3 overdue open tasks, or (event within 7 days and any open task due before the event is overdue). _At risk_ if any overdue or blocked open task, or (event within 14 days and progress < 70%). Otherwise _On track_. Health shows its reason ("2 tasks late"). |

Project event windows include Bahrain today through today + 7/14 calendar days respectively, including both boundaries. A past event date alone does not trigger countdown risk. The empty-project progress ratio is 0, so an upcoming event within 14 days with no progress is At risk under the same formula. P1-02 computes these temporary metrics on read using the injected clock, Holiday table and overdue threshold; it does not add scheduled jobs. Project-wide metrics are computed before S10 task-list filters.

**Reporting periods (P3-01).** The 12-week chart contains the last twelve completed Sunday–Thursday work weeks, including weeks with zero completions. Its final four weeks supply the on-time rate and the comparison for Done this week. The start-to-done metric counts working days for completions dated today or in the preceding 29 Bahrain calendar dates. Monthly rollover counts use this month’s `ROLLED_OVER` events on the person’s visible accepted work.

Completion history uses the owner and effective deadline recorded when the task was marked Done. Later owner and due-date edits preserve those results. For older records, the first subsequent edit can recover the previous value. A legacy edit recorded at the exact completion time leaves that value unknown. Unknown deadlines contribute to the completion count. A completion qualifies as on time only when its deadline is known and it met that deadline. Current task visibility applies before reading any history. Needs attention uses shared tasks, with one reason per task in priority order.

---

## 10. Seed data (development & tests)

The implemented fixture is fixed at **2026-10-28T07:00:00Z**, independent of the wall clock. It uses synthetic `.invalid` addresses and explicit stable IDs/timestamps. Repeated seeding upserts only its fixture rows in one transaction, appending missing audit entries without editing existing ones. It never truncates or deletes unrelated data. Production/Railway environments are refused; the CLI also restricts targets to local hosts. Tests require a separately migrated PostgreSQL database whose name ends in `_test`, with no fallback to the application URL (D-35). Sample holidays are explicitly labeled development examples, not an official Bahrain calendar.

`pnpm db:seed` creates, deterministically:
- Departments: Management, Technology, Marketing, Business Development.
- Users (persona names from `02-user-journeys.md`): Hassan (EXECUTIVE), Yousif (MANAGER, BD), Mohamed (ADMIN, Technology), Ali + Noor (MEMBER, Technology), Layla (MANAGER, Marketing), Sara (MEMBER, Marketing, designer), Huda + Omar (MEMBER, Marketing). Arabic names filled.
- Projects: "Gala 2026" (EVENT, 15 Dec 2026, from the Standard Event template), "Website Revamp" (Technology), "Q4 Campaign" (Marketing).
- ~60 tasks across all statuses, including: overdue tasks, a task rolled over 3 times, a blocked task, items in review, pending inbox requests (one from Hassan), private tasks, completed tasks spread over 12 weeks (so charts have data).
- Holidays: a sample set for the current year (admin replaces with official dates).
- Template "Standard event" (see §11).
- In tests, a fixed clock: Wednesday 28 Oct 2026 10:00 Asia/Bahrain.

## 11. Default event template: "Standard event"

| Offset | Task |
|---|---|
| −56 days | Confirm event date, budget and goals |
| −56 | Shortlist and book venue |
| −49 | Guest list draft |
| −42 | Sponsor outreach list |
| −42 | Event branding and key visual |
| −35 | Invitations designed |
| −28 | Invitations sent |
| −28 | Catering and AV booked |
| −21 | Social media plan |
| −14 | RSVP follow-up |
| −14 | Run-of-show draft |
| −7 | Final headcount to venue and caterer |
| −7 | Printed materials and signage ready |
| −2 | Full rehearsal / venue walkthrough |
| 0 | Event day checklist |
| +3 | Thank-you messages and photo sharing |
| +7 | Event wrap-up: results and lessons |

Managers and admins edit templates from Settings › Templates. The shipped Standard event template appears in an empty workspace and is stored under a real account on first use. Editing a template affects future plans. Saved task and plan-step content keeps its original dates, titles and checklists.

Each preview shows the event-date offsets after moving any non-working date back to the previous working day. Creating the project and applying the template happen in one transaction, with a receipt that makes a repeated submission safe. Steps assigned to the person applying the template become accepted work. Other assigned steps go to the recipient’s Inbox, with one notice per recipient and the usual phone preferences. A batch stays visible while the recipient has at least one shared pending request from it.

Steps with no owner stay on the project plan with their proposed dates. Project editors can assign them while the project is active. They appear in neither the accepted task counts nor the Inbox until assigned. Changing the project date or type preserves all saved step dates.
