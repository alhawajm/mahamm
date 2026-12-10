# 07 · Build Plan

Phased plan. **No fixed dates; each phase starts only when the previous phase passes its gate.** Each task ID is one Codex task and one pull request. Ready-to-paste prompts per phase are in `prompts/`.

```
Design track (Figma)   D-01 ──► D-02 ──► D-03 ──► D-04
                         │        │        │
Build                  Phase 0 ─► Phase 1 ─► Phase 2 ─► Phase 3 ─► (Phase 4)
Who uses it                       Tech team   + Marketing  + Chairman, BD = everyone
```

Rule of thumb for Codex: if a task looks bigger than ~600 changed lines, split it and note the split in the PR.

---

## Design track (UI/UX team, in parallel)

| ID | Deliverable | Needed before |
|---|---|---|
| **D-01** | Figma library from `design/tokens.css`: color variables (light + dark modes), text styles (Arabic + English), spacing, radius, and the components in `04-design-system.md` §5 in all states. | P0-06 |
| **D-02** | Phone + desktop, Arabic + English, light + dark: Sign in, Welcome, My Day, Capture, Inbox, Task detail, Plan my day. Use `prompts/00-design-prompt.md` with an AI design tool as a starting point, then refine by hand. | P1-03 |
| **D-03** | Team, Projects list, Project (list + board + event), Weekly Review (TV), Notifications, Settings. | P1-08 / P2-07 |
| **D-04** | Overview dashboard, My stats, empty-state illustrations (line style, 2 colors max), app icon + PWA icons, email templates. | P3-02 |

Hand-off: share Figma links in the PR description; Codex implements from the Figma frames (via the Figma MCP server if configured, otherwise screenshots + this spec). Where Figma and docs disagree, the designer decides and records it in `08-decisions-log.md`.

---

## Phase 0 · Foundation (no users yet)

**P0-01 · Repository scaffold & CI**
- Next.js (App Router) + TypeScript strict + pnpm; ESLint (incl. no-literal-strings for JSX text) + Prettier; Tailwind configured so theme colors/spacing/radius map to the CSS variables in `design/tokens.css` (and default palette colors are removed); folder layout from `06-architecture.md` §2; `docker-compose.yml` with Postgres 16; `.env.example` listing every variable.
- GitHub Actions running every gate in `06-architecture.md` §11 (e2e job may be empty for now).
- **Done when:** a fresh clone installs from the pinned lockfile and runs `pnpm dev`, lint/format/type/test/build checks, and the scaffold smoke tests; `docker compose up -d db` starts healthy Postgres; CI is green; `bg-blue-500` fails lint/build; `ml-4` fails `check-rtl-classes`. Migration/seed commands belong to P0-02 and scheduler execution to P0-08; do not implement fake passing placeholders in P0-01 (D-28).

**P0-02 · Database schema & seed**
- `prisma/schema.prisma` from `05` §3 (+ `searchText` column on Task/Project with trigram index); first migration; `prisma/seed.ts` per `05` §10–11, deterministic.
- **Done when:** `pnpm db:seed` twice produces identical data; an integration test asserts seed counts and that one task has `rolloverCount = 3`, one is blocked, one is PENDING from the executive, two are private.

**P0-03 · Time & clock**
- `src/lib/clock.ts` (injectable), `src/lib/time.ts` helpers from `05` §1.
- **Done when:** unit tests cover Fri/Sat mapping, holidays, end/start of work week, working-day arithmetic across a holiday, deadline instant with and without `dueTime`; coverage ≥ 95%.

**P0-04 · Authentication & permissions**
- Auth.js with Microsoft Entra ID (single tenant), tenant check, user upsert by `oid`, `ADMIN_EMAILS`, inactive users blocked; test-mode credentials provider guarded as in `06` §4; `permissions.ts` with `can()` and `visibleTasksWhere()`.
- **Done when:** unit tests for every row of the permissions table in `05` §2; a test proves the test provider is absent when `NODE_ENV=production`; sign-in works locally with test mode.

**P0-05 · i18n, fonts, theme**
- next-intl with locale from profile/cookie; `<html lang dir>`; reuse the checked-in Tajawal (Arabic subset; 400/500/700) + Montserrat (Latin subset; 400/500/600) files through `next/font/local` (D-31), per `04` §3; theme System/Light/Dark with **no flash** (inline script sets `data-theme` before paint); `DirectionalIcon` component.
- The D-73 follow-up replaces the shell and entry logo with one localized Mahamm lockup. The compact rail, favicon and PWA icons use the matching folded-ribbon mark. The brand geometry and generation command are in `04` §12.
- **Done when:** switching language flips layout without reload glitches; in a mixed sentence Arabic letters render in Tajawal and Latin letters/digits in Montserrat; theme persists per user; Lighthouse shows no layout shift from fonts on the shell; a page with mixed Arabic/English user text renders correctly.

**P0-06 · UI kit** (needs D-01; D-43 records the temporary local review path while Figma is capped)
- shadcn/ui components restyled with tokens, list in `04` §5 items 1–16 (charts can stub), all states; developer gallery at `/dev/components?allStates=1` (404 in production). `/dev/components` opens the focused `/dev/preview` review by default.
- **Done when:** kitchen sink renders every component × state in light/dark × ltr/rtl; axe: zero serious/critical; visual snapshot committed.

**P0-07 · App shell & entry screens**
- Sidebar / top bar / bottom nav (responsive per `03` Navigation), route stubs with proper empty states, S01 Sign in, S02 Welcome (language + theme steps; notification step placeholder until P2-05).
- **Done when:** e2e J1 (minus notifications step) passes in en + ar on phone and desktop viewports.

**P0-08 · Deployment, jobs skeleton, backups**
- Railway: web service, Postgres, cron service (`pnpm jobs:tick` every 5 min, writes a heartbeat `JobRun`), `/api/health`, encrypted nightly `pg_dump` to a private bucket with 30-day retention, `docs/runbook.md` (deploy, rollback, restore, rotate secrets). D-48 records the user's Hobby-plan choice replacing Pro-only daily/weekly volume backups with encrypted dumps and verified restores.
- **Done when:** production URL signs in with real Microsoft accounts; heartbeat runs every 5 min; **restore drill performed and recorded** in the runbook.

**P0-09 · Capture parser**
- `src/lib/capture/` per `05` §6: normalization, lexicon (en + ar), tokens with spans, defaults.
- **Done when:** the golden table (`05` §6.6) passes verbatim, plus ≥ 100 additional cases (weekends, holidays, ambiguous names, mixed scripts, Arabic-Indic digits, time heuristics); runs < 1 ms per call.
- Implementation evidence: [P0-09 validation](p0-09-validation.md), including the explicit context API, user-confirmed conflict rules, regression corpus and repeatable CI performance gate. Capture UI and task persistence remain Phase 1 work.

**Phase 0 gate:** all CI gates green; production deployed; backups proven; Mohamed signs off on the focused staff-facing My Day/capture preview in both languages and themes. Developers own full component-state verification; the owner does not need to review a control inventory.

The [foundation review pack](phase-0-review.md) provides one simple preview, eight-way images, capability map and evidence boundaries. The previous crowded review was rejected; the revision does not itself record sign-off. [UX research and validation](ux-method.md) describes the Double Diamond loop used for subsequent UI milestones; [P1-01 readiness](p1-01-readiness.md) records the now-approved lifecycle/private-task policies, with implementation pending.

**Continuation decision (D-57, 12 November 2026):** after delivery of the simplified preview, the owner instructed continuation into Phase 1. This go-ahead authorizes P1-01 work from the simplified foundation. Separate full visual sign-off, unfinished Figma deliverables and staff usability validation are not claimed by that instruction.

---

## Phase 1 · The core loop → **Tech team starts using it daily**

**P1-01 · Task service**
- Create/update, lifecycle transitions (`05` §5.1), blocked flag, review flow, drop/reopen, creator delete window, Activity logging, `lastActivityAt`.
- **Done when:** integration tests cover every allowed and forbidden transition and every permission rule; Activity entries written for each change.
- D-59 splits this milestone into the following focused task IDs/PRs so persistence and lifecycle changes can be reviewed separately. Work on **P1-01a, then P1-01b**; P1-01 is complete only when both pass their criteria and the repository quality gates.

**P1-01a · Task persistence, permissions and audit**
- Create, privacy-filtered read by ID, property updates and creator-window deletion through thin validated API routes and task services. Enforce fresh active actors, mandatory accepted owner/date, D-40 assignment, D-55 personal ownership and D-58 privacy changes. Keep task changes, append-only Activity and `lastActivityAt` consistent under an injected clock.
- **Done when:** unit/integration tests cover allowed and forbidden create/read/update/delete cases, private/not-found equivalence, stale role/active state, date/default rules, the deletion boundary, audit survival, rollback and concurrent mutations. Task mutation and audit writes are atomic. View/list queries remain with their screen milestones.

**P1-01b · Task lifecycle, blocking and review**
- Implement accepted-work transitions, pause, blocking/unblocking, reviewer-only approve/return, sender cancellation, drop and reopen using the same transactional service/audit foundation (`05` §5; D-54).
- **Done when:** unit/integration tests cover every allowed and forbidden transition, role/relationship/privacy/acceptance rule, required reason/comment, timestamps and first-start preservation, blocking duration, closing/planning cleanup, rollback and concurrency. Each meaningful change updates `lastActivityAt` and appends its audit event.

**P1-02 · Projects**
- CRUD, archive, pins, department tags; S09 Projects list; S10 Project page (list view, filters).
- **Done when:** both parts below pass their acceptance criteria and quality gates; project progress and temporary health follow `05` §9. D-62 resolves deletion, accepted-work inclusion and derived People. D-63 splits service/API and staff UI into focused PRs under the approximate 600-line review guideline; work on one subtask ID at a time. [Readiness and design direction](p1-02-readiness.md).

**P1-02a · Project service, metrics and API**

- Validated create/read/update/delete, archive/restore, self-scoped pins and department tags; temporary privacy-filtered progress/health and accepted work/People. Server permissions, fresh actors, injected time and atomic append-only audit per `05` §3.1/§9.
- **Done when:** unit/real-Postgres/API tests cover owner/management permissions, private/pending/declined exclusions, metrics and event-date boundaries, filters, no-ops, archive/task/pin preservation, delete restrictions including hidden work/recurrences, rollback and concurrency. Verify parser-resolved `#project` IDs link through the task API, and new links reject archived projects. No new UI/schema/dependency is required by this part.

**P1-02b · Projects list and status-grouped work**

- S09 and S10 list layouts, progressive filters, create/edit sheets and actual project actions using existing components. Keep task capture/detail/lifecycle affordances honest until their UI milestones; no fake fields or status buttons. Board and advanced event views remain later.
- **Done when:** bilingual e2e covers create/open/edit/pin/archive/restore/delete and filters, including errors/rollback, keyboard/focus recovery, long names and privacy-safe People/counts. Verify loading/empty/error/offline and en/ar × light/dark × 375/1440 layouts. Project work is accepted-only; closed list history has no board-specific seven-day cutoff. Full capture `#project` end-to-end belongs to P1-03, where capture is implemented.

**P1-03 · Capture UI** (needs D-02)
- S04 desktop bar + phone sheet; live chips with un-parse; `@`/`#` autocomplete with load hint; Requested-by; keeps focus; optimistic save + Undo toast.
- **Done when:** e2e J2 in en + ar: open → saved in ≤ 3 interactions plus typing; chips match parser output; undo removes the task. Include create/open project → capture with `#project` → saved task in that project's work; P1-02a separately verifies parser-to-task-API linkage (D-63).
- D-67 adopts the following focused parts: **P1-03a, then P1-03b**, one task ID/PR at a time. The parent requires both parts and their checks. S04's Description/Checklist/Private/Requested by controls remain included. Offline queuing/replay remains P2-06; P1-03 retains the open app's unsaved draft and blocks offline saving without a false sync promise. See [readiness](p1-03-readiness.md).

**P1-03a · Capture context, checklist creation and pure draft contract**
- Minimal authenticated capture context/DTOs with active people/projects, explicit business time/holidays and only authorized load hints (D-66). Extend strict task create with optional `checklist: string[]`, atomically creating ordered ChecklistItem rows with Task/Activity; keep TaskDto unchanged. Supply pure state/adapter helpers for literal chip removal, explicit ID choices, unresolved-input blocking and immutable submission data.
- **Done when:** unit/real-Postgres/API checks prove fresh actor/role validation, minimal response/no private content, self/management-only counts, private exclusion and due-week-or-overdue deduplication, active reference validation, ordered checklist persistence and task/checklist/audit rollback. Pure tests cover source spans, literal corrections, duplicate-name ID selection, defaults, privacy/assignment rules and parser regression cases. No schema, library or live capture screen is added by this part.

**P1-03b · Real composer, shell integration and J2**
- One-input desktop/tablet capture and phone center-plus Sheet, reversible chips and inline `@`/`#` choices, authorized load hints, progressive Requested by/Description/Checklist/Private, project prefill, TanStack optimistic reconciliation, retained draft/focus and five-second Undo. Ordinary capture to another owner stays PENDING for every role under D-40; do not add an undocumented direct-assignment UI.
- **Done when:** J2 passes in en/ar within the interaction target, including project → capture → saved accepted work and Undo deletion. Verify choice resolution/literal chip corrections, checklist/requester/private details, failed-save recovery without lost or overwritten drafts, rollback, honest offline blocking and keyboard/IME behavior. Verify all eight locale/theme/375/1440 layouts, accessibility/long names and existing shell/query regressions. Notifications remain their later milestones; saving/routing feedback does not claim delivered receipts.
- Implementation/checkpoints: [capture validation](p1-03b-validation.md); [PR23](https://github.com/alhawajm/mahamm/pull/23) holds the final CI/release handoff after P1-03a/PR22.

**P1-04 · Inbox**
- S05 For me / Sent by me. Accept (date), Decline (reason), Merge (D-69), Ask and reply. Executive requests are listed first. Pending work is excluded from accepted work views. Requesters can recover a declined request or cancel an unaccepted request as documented in `05` §5.2 and D-54.
- **Done when:** J3 covers all four branches and requester outcomes in en and ar, including keyboard checks and light/dark snapshots. Real PostgreSQL integration tests cover the acceptance rules in `05` §5.2. Notification delivery follows in its scheduled milestones.

**P1-05 · My Day & task row**
- S03 sections and ordering per D-70 and D-120. Reuse the task row from `04` §6 with lifecycle actions, a status menu on long-press or right-click, and phone swipes that mirror in Arabic. Enter and tapping the title open a task summary. The Schedule swipe uses the due date picker.
- **Done when:** visual snapshots (light/dark × ar/en) committed; keyboard J/K/Enter/S/D work; swipe works on touch emulation.

**P1-06 · Task detail**
- S07 side panel (desktop) and full page (phone): inline title edit, properties, blocked banner, checklist (dnd-kit reorder), markdown description (sanitized), activity + comments with `@mention`.
- D-71 allows anyone with access to a shared accepted task to comment. D-72 opens a duplicate draft with copied details and an unchecked checklist, then asks for a due date. Mention notification records are created here. Delivery and the notification center follow the notification milestones.
- **Done when:** e2e J5 and J6 in en + ar; comment mention creates a notification; Activity timeline shows system events muted and comments prominent.

**P1-07 · Plan my day**
- S06 two-step sheet; DayPlan; "usually finish" (hidden < 10 days history); card hides at 12:00.
- **Done when:** e2e J4 in en + ar; unit tests for the median calculation and card visibility with fixed clock.

**P1-08 · Team view** (needs D-03)
- S08 cards + person page; visibility rules (counts only for managers+/self).
- **Done when:** member vs manager e2e shows correct differences; private tasks never appear.

**P1-09 · Project board**
- Board view with columns To Do / In Progress / In Review / Done (7 days), dnd-kit with keyboard support, RTL column order from start side; view preference remembered.
- **Done when:** drag and keyboard moves both change status through the task service (same rules as elsewhere).

**P1-10 · In-app notifications**
- `notify()` core with recipients/dedupe per `05` §7 for: REQUEST_RECEIVED, REQUEST_ANSWERED, BLOCKED, UNBLOCKED, REVIEW_REQUESTED, REVIEW_RESULT, TASK_DONE, MENTIONED, COMMENT; S14 panel; unread badge.
- **Done when:** integration tests: correct recipients, never the actor, dedupe on retry, private-task safety.

**P1-11 · Daily digest in Mahamm**
- Bilingual live digest on My Day. The `digest` job adds a tray reminder on Bahrain working days at each person's configured time if there's something to review (D-79).
- **Done when:** digest content matches `05` §7.1 in both languages, links open the right requests and tasks, private work is absent from the digest, and repeated or concurrent ticks create one reminder per qualifying person per day. Verify the flow on the deployed app and scheduler.

**P1-12 · Settings**
- S15 profile, language, theme, digest reminder preferences, quiet hours, and personal invitation links (D-80). Admins manage existing users, roles, and departments.
- **Done when:** presentation changes apply immediately, saved reminder settings reach the scheduler, non-admins receive a clear 403 on admin routes, and a verified work-account holder can share a single-use invite that lets a new Member enroll and return with a passkey.

**P1-13 · Search & shortcuts**
- S16 command palette with Arabic normalization; shortcut map and `?` overlay.
- **Done when:** searching `سارة`/`ساره` finds Sara's tasks; shortcuts don't fire inside inputs.

**P1-14 · Pilot readiness**
- e2e J1–J6 (en + ar), axe clean, My Day performance budget met, "Report a problem" link (mailto admin), seed replaced by real users/projects for production.
- Use the [tech pilot tutorial](tech-pilot-tutorial.md) to start with real team work on day one.
- Pilot feedback D-88 adds All my tasks to My Day so people can find owned work beyond the current week.
- **Phase 1 handoff (D-89):** the owner waived the two-week usage gate. Staff can use the shipped release and report issues as they arise. Mobile startup remains a measured follow-up.

---

## Phase 2 · The discipline engine → **Marketing joins**

**P2-01 · Jobs runner** — tick infrastructure, `isDue`, JobRun, quiet hours, held delivery (`deliverHeldPush`), failure email to admin. *Done when:* simulated week with `--now` produces the expected JobRuns exactly once.

**P2-02 · Overdue, escalation, inbox & review reminders** — jobs per `05` §8. *Done when:* fixed-clock integration tests for each threshold, including holidays and weekends.

**P2-03 · Stale detection** — nudges with push actions; requester notice. *Done when:* push action endpoint works with signed single-use tokens; tests for stale periods.

**P2-04 · Weekly rollover** — Friday 00:05 job, ↻ badge, Needs decision flag. *Done when:* tests prove one increment per week per task, none for PENDING/closed/private-excluded counts.

**P2-05 · Web push** — VAPID, `sw.js`, subscribe in onboarding step 3 + settings, iOS Home Screen instructions, test push, 410 cleanup. *Done when:* push received on Android Chrome and installed iOS app (manual check recorded in PR).
- Check Android and iOS delivery during final testing after development changes (D-124).

**P2-06 · PWA & offline capture** — manifest, icons, install prompt, offline banner, IndexedDB capture queue with replay. *Done when:* e2e (offline emulation): capture while offline → appears after reconnect, no duplicates.

**P2-07 · Weekly Review** (needs D-03) — S11 presentation mode, five sections, inline decisions (`DECIDED_IN_REVIEW`), WeeklyReview record, TV readability. *Done when:* e2e J8 in en + ar; arrow keys navigate; works at 1920×1080 at 125% zoom.

**P2-08 · Attachments** — bucket storage, signed URLs, 25 MB limit, image thumbnails, private-task safety. *Done when:* integration tests on access control; upload/download e2e.

**P2-09 · Recurring tasks** — weekly-pattern recurrence, `recurrence` job. *Done when:* tests across holidays (snap to previous working day) and idempotency.

**P2-10 · Decisions everywhere & WIP limit** — New date / Hand over / Split / Drop quick actions on overdue rows (My Day, Review, Overview); WIP soft-limit prompt. *Done when:* e2e J7 in en + ar.

**P2-10b · Home and Calendar** — Home is the first destination and puts the work summary and My Day together. A dated task calendar replaces Review’s calendar icon in the navigation. Home links to Weekly Review and the role-gated Team Overview. *Done when:* the bilingual browser journey verifies navigation, an upcoming month’s tasks, and opening Task Detail, and integration tests verify Calendar access and date bounds.

**P2-11 · Admin: holidays, thresholds, system** — S15 admin pages; System page with versions, job runs, test buttons. *Done when:* changing a threshold changes job behavior in tests.

**P2-12 · Marketing readiness** — [20-minute onboarding session script](onboarding.md). The native Arabic copy review is deferred until all v1 development is finished (D-108).
- **Rollout review after development (D-108).** Review marketing and tech feedback as it comes in. Track the first three Sunday reviews against the 15-minute target and revisit adoption after three weeks of use. Use seeded walkthroughs to find issues during development.

---

## Phase 3 · Management view → **Chairman & BD join (everyone)**

Automated checks and seeded walkthroughs accompany each milestone. The staff, management and Chairman reviews below take place together after v1 development (D-108).

**P3-01 · Metrics** — pure formulas (`05` §9) + queries; seeded 12-week history; tests for every metric including private/pending exclusions.

**P3-02 · Overview** (needs D-04) — S12 tiles, Needs attention, charts (with table view), project health, workload with soft-limit line, upcoming events; dashboard rules `04` §10; chart rules `04` §2.4. *Development checks:* axe clean; snapshots. *Post-development review:* record whether Mohamed and one manager can answer "Are we OK?" within five seconds.

**P3-03 · Stats** — S13 personal stats; managers see others'. Supportive copy.

**P3-04 · Weekly summary** — in-app template per `05` §7.2, published after review or Sunday 12:00 Bahrain. Verify one report and notice per week, current access checks, and rendered report snapshots in both languages.

**P3-05 · Events & templates** — event date, countdown, weeks-before grouping and timeline strip, template apply (J10) with batched inbox notifications, templates editor. *Done when:* e2e J10 in en + ar; template dates snap to previous working day.

**P3-06 · Executive experience** — J9 on phone; "My requests"; tile → filtered list. *Development check:* e2e J9. *Post-development review:* record the Chairman’s feedback after a 10-minute phone trial.

**P3-07 · Microsoft profile photos** — cached small avatars; fallback initials.

**P3-08 · Company rollout** — full e2e J1–J10, performance and accessibility audit, restore drill repeated, `docs/admin-handbook.md`.
- [Admin handbook](admin-handbook.md) and [repeat restore evidence](runbook.md#repeat-restore-drill--6-december-2026). The restore compared all 33 tables and the schema in an isolated database, then rehearsed the profile-photo migration.
- Visual and axe coverage uses seeded, signed-in journeys. My Day, Inbox, Task Detail, Overview and Weekly Review each have eight screenshot baselines across English and Arabic, light and dark, and phone and large-screen layouts. Weekly Review uses its TV presentation viewport for the large-screen cases.
- **After rollout:** review the success measures in `01` §7 after four weeks of company use.

---

## Phase 4 · Later (only after v1 is stable)

- **WhatsApp urgent alerts** via the official WhatsApp Business Platform (business verification, dedicated number, approved templates, per-message cost). Only for escalations and urgent overdue.
- **Office TV mode**: read-only rotating Review/Overview screens on a wall display.
- **AI slot**: optional provider for weekly summary prose and smarter capture (rules in `06` §10).
- Power features: bulk edit, saved filters, more shortcuts.
