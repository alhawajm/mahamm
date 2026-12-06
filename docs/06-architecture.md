# 06 · Technical Architecture

Chosen for: a ten-person team, near-zero budget, a team building with Codex, Arabic + English, and long-term maintainability by in-house developers. Boring, mainstream, well-documented technology on purpose: AI coding agents make fewer mistakes on popular stacks, and new hires already know it.

---

## 1. Stack

| Layer | Choice | Why |
|---|---|---|
| Language | **TypeScript** (strict) everywhere | One language front to back; types catch AI mistakes early |
| App framework | **Next.js** (App Router), React | Frontend + backend in one project; most common modern stack |
| Package manager | **pnpm** | Fast, strict |
| Database | **PostgreSQL 16** | Reliable, free, great for reporting queries |
| ORM | **Prisma** | Readable schema, safe migrations, very familiar to Codex |
| Auth | **Auth.js** (next-auth v5) with the **Microsoft Entra ID** provider | Sign in with existing work accounts; restricted to company tenant |
| i18n | **next-intl** (no locale in URL; locale from user profile/cookie) | ICU plurals (Arabic has six forms), RTL via `dir` |
| Styling | **Tailwind CSS** mapped to `design/tokens.css` + **shadcn/ui** (Radix) | Accessible primitives, fully restylable, logical-property classes for RTL |
| Fonts | **Tajawal** (Arabic) + **Montserrat** (Latin), checked-in subsets through `next/font/local` (D-31) | Raedat-aligned fonts with retained OFL provenance; no build-time or runtime font-provider request |
| Icons | **Lucide** | Consistent, tree-shakeable |
| Client data | **TanStack Query** | Caching + optimistic updates with rollback |
| Validation | **zod** | One schema for API input, forms and tests |
| Dates | **date-fns** + **@date-fns/tz** | Explicit time zones, tree-shakeable |
| Charts | **Recharts** wrapped in our chart components | Simple bar/line charts, RTL-capable axes |
| Drag & drop | **dnd-kit** | Accessible, keyboard support, works RTL |
| Ordering | **fractional-indexing** | Stable manual sort without renumbering |
| Markdown | **react-markdown** + **rehype-sanitize** | Task descriptions/comments (markdown textarea, rendered safely) |
| Push | **web-push** (VAPID) + handwritten service worker | Free phone/desktop notifications, no third-party service |
| Optional email sender | **Microsoft Graph** `sendMail` via **@azure/msal-node** (client credentials) | Retained for an independently configured sender |
| Offline capture queue | **IndexedDB** | Shared runtime for the capture composer and service worker |
| Logging | **pino** | Structured logs readable in Railway |
| Unit/integration tests | **Vitest** + Testing Library | Fast |
| E2E | **Playwright** + **@axe-core/playwright** | Journeys in both languages; accessibility checks |
| CI | **GitHub Actions** | Free for this size |
| Hosting | **Railway**: web, Postgres, scheduled jobs and backups, with private buckets for backups and task attachments | ~USD 10–20/month estimate |

Use the latest stable versions at project start; pin them in the lockfile; upgrade deliberately.

P0-02 uses Prisma **7.10.1**, its matching `@prisma/adapter-pg` and generated `prisma-client` ESM TypeScript output. `pg`/`@types/pg` provide PostgreSQL driver plumbing, `tsx` runs the seed, and `server-only` protects `src/server/db.ts` from client imports (D-33). `prisma.config.ts` loads the ignored local environment with Node 24's native loader; no dotenv dependency is needed. `DIRECT_URL` selects migration connectivity, `DATABASE_URL` selects application connectivity, and `TEST_DATABASE_URL` must select an isolated `_test` database. Generate without credentials during install/typecheck/build; apply migrations explicitly against the selected database. Generated client files are ignored and excluded from authored-code lint/design checks, not committed.

---

## 2. Repository layout

```
/
├─ AGENTS.md                     # Codex instructions (read first, always)
├─ docs/                         # this package; the source of truth for behavior
├─ design/tokens.css             # design tokens (imported by globals.css)
├─ design/brand/                 # Raedat logos, app icon, contour style elements (SVG)
├─ messages/
│  ├─ en.json
│  └─ ar.json
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/
│  └─ seed.ts
├─ public/
│  ├─ sw.js                      # service worker: push + notificationclick + capture queue sync
│  └─ icons/                     # 192, 512, maskable, apple-touch
├─ src/
│  ├─ app/
│  │  ├─ (auth)/sign-in/page.tsx
│  │  ├─ (auth)/welcome/page.tsx # first run; completed users go to My Day
│  │  ├─ (app)/layout.tsx        # shell: sidebar / top bar / bottom nav
│  │  ├─ (app)/(day)/page.tsx    # My Day; loading after the shell auth guard
│  │  ├─ (app)/inbox/
│  │  ├─ (app)/team/  team/[userId]/
│  │  ├─ (app)/projects/  projects/[projectId]/
│  │  ├─ (app)/tasks/[taskId]/   # full-page task (phone + deep links)
│  │  ├─ (app)/review/
│  │  ├─ (app)/overview/
│  │  ├─ (app)/stats/  stats/[userId]/
│  │  ├─ (app)/settings/  settings/admin/*
│  │  ├─ api/                    # route handlers (thin): validate → service → respond
│  │  ├─ dev/components/         # component kitchen sink (dev only, 404 in production)
│  │  └─ manifest.ts
│  ├─ components/
│  │  ├─ ui/                     # shadcn components restyled with tokens
│  │  ├─ task/                   # TaskRow, StatusButton, TaskDetail, Chips…
│  │  ├─ charts/                 # BarChart, LineChart, ProgressBar, StatTile (+ table view)
│  │  └─ shell/                  # Sidebar, BottomNav, TopBar, CaptureBar
│  ├─ features/                  # feature hooks + composed views: my-day, inbox, plan, team, project, review, overview, settings
│  ├─ server/
│  │  ├─ db.ts
│  │  ├─ auth/auth.ts            # Auth.js config
│  │  ├─ auth/permissions.ts     # can(), visibleTasksWhere()
│  │  ├─ services/               # ALL business logic lives here (task, inbox, plan, project, review, stats, template, settings)
│  │  ├─ notify/                 # notify(), channels (inapp, push, email), email templates (ar/en)
│  │  └─ jobs/                   # tick.ts + one file per job
│  ├─ lib/
│  │  ├─ time.ts                 # BUSINESS_TZ and working-day helpers (pure)
│  │  ├─ capture/                # parser + lexicon (pure)
│  │  ├─ metrics.ts              # derived states and metric formulas (pure)
│  │  └─ clock.ts                # injectable clock (real in prod, fixed in tests)
│  └─ ai/                        # AI slot: provider interface + NoopProvider (see §10)
├─ tests/
│  ├─ unit/                      # pure functions (time, parser, metrics, permissions)
│  ├─ integration/               # services against a real test Postgres
│  └─ e2e/                       # Playwright: one spec per journey (J1–J10), ar + en
└─ tools/
   ├─ check-contrast.mjs         # token contrast gate (CI)
   └─ check-rtl-classes.mjs      # bans physical left/right classes (CI)
```

**Layering rule:** UI → API route → service → Prisma. Services receive `(actor, input, clock)` and own all business rules and permission checks. Route handlers contain no business logic. Pure helpers in `src/lib` have no I/O.

---

## 3. API design

- REST-ish JSON route handlers under `/api`, each with a zod schema for input and output.
- Examples: `GET /api/my-day`, `POST /api/tasks`, `PATCH /api/tasks/:id`, `POST /api/tasks/:id/status`, `POST /api/tasks/:id/block`, `GET /api/inbox`, `POST /api/tasks/:id/request`, `POST /api/plan`, `GET /api/team`, `GET /api/overview`, `GET /api/review`, `POST /api/review/:weekStart/decisions`, `POST /api/push/subscribe`, `GET /api/search?q=`, `GET /api/health`.
- `GET /api/my-day/requests` binds the no-store response to the signed-in requester and applies current task visibility before reading activity. My requests shares the account’s My Day query invalidation on task and Inbox changes.
- Inbox commands validate a strict action payload for Accept, Decline, Merge, Ask, Reply, Reassign, Take or Drop. The read endpoint returns only the current actor's views, authorized choices and personal workload.
- Errors: `{ error: { code, messageKey } }` where `messageKey` is an i18n key; HTTP status codes used properly (400 validation, 403 permission, 404 hidden/not found; private tasks return 404 to non-owners, never 403, so their existence isn't revealed).
- Mutations return the updated entity so the client cache can reconcile optimistic updates.
- Server Components may read via services directly for first paint; client mutations go through the API + TanStack Query.
- `GET /api/review` returns the authenticated account’s current Bahrain review with `no-store`. The presentation response contains the team workload total. The workspace response can also contain counts authorized for the viewer. The client keys its cache by account, role and view. A transient failure retains the snapshot with a retry message. An authorization failure clears the displayed review data.
- `POST /api/review` applies a task decision or finishes the current Bahrain week’s review. Task decisions verify the submitted revision, record `DECIDED_IN_REVIEW` alongside the task update, and use a request ID to handle retries. Finishing is repeatable and preserves the first completion date.
- Task attachment uploads use an authenticated route that reads and limits each file’s bytes directly. Downloads and thumbnails use a short-lived Mahamm URL tied to the viewer, task, file, and purpose. The server checks the current task permissions again when serving the bytes. The scheduler retries deletion from a database queue. The web and jobs services use a dedicated private bucket so they never need the backup bucket’s credentials.

---

## 4. Authentication (Microsoft Entra ID)

1. Register a **single-tenant** app in Entra ID ("Mahamm"). Redirect URI `https://<domain>/api/auth/callback/microsoft-entra-id` (+ localhost for dev). Delegated permissions: `openid profile email User.Read`.
2. Env: `AUTH_SECRET`, `AUTH_MICROSOFT_ENTRA_ID_ID`, `AUTH_MICROSOFT_ENTRA_ID_SECRET`, `AUTH_MICROSOFT_ENTRA_ID_ISSUER=https://login.microsoftonline.com/<tenantId>/v2.0`.
3. `signIn` callback: reject unless verified ID-token `iss`/`tid` match the company tenant, `oid` is valid and optional member claim `acct` is `0`; resolve/create `User` by `oid`; reject `active = false` users. Configure `acct` as an ID-token optional claim in Entra. Guest or missing-member claims fail closed (D-39).
4. First admins must match both comma-separated `ADMIN_EMAILS` and immutable `ADMIN_MICROSOFT_OIDS`, on first sign-in only (D-39). Email is contact/display data, not an identity or authorization key. Existing app roles/profile/preferences are preserved; email collisions never link identities.
5. Sessions: database or JWT, Codex's choice, but session must carry `userId`, `role`, `locale`, `theme`; role changes take effect on next request (re-read role server-side for permission checks, never trust the token alone).
6. **Test mode:** a credentials provider exists only when `AUTH_TEST_MODE=1` **and** `NODE_ENV !== "production"`. A unit test asserts it is absent in production config.
7. Avatars: keep Auth.js’s eager provider photo fetch disabled. After a verified active work sign-in, use the existing delegated `User.Read` access token to request that person’s 48×48 photo. Store the normalized JPEG or the result of a missing-photo check for 24 hours. A Graph or cache failure leaves sign-in available. Serve the stored photo through `GET /api/team/:userId/avatar` to signed-in viewers with Team access, with a fresh active-account check and private, uncached HTTP responses. Personal accounts and missing photos use initials. Keep access tokens and image bytes out of sessions. [Microsoft Graph profile photo](https://learn.microsoft.com/en-us/graph/api/profilephoto-get?view=graph-rest-1.0)
8. **Personal invitations (D-80):** an active, verified work account issues a seven-day one-time link from Settings. The browser keeps the token in the invite fragment until it submits a same-origin form. Mahamm stores the token hash. A successful WebAuthn registration atomically consumes the invite and creates a Member identity with a distinct passkey. Existing work and personal accounts keep their own identity bindings.
9. **Personal sign-in:** SimpleWebAuthn generates and verifies the browser ceremony against the configured origin and RP ID with user verification required. Signed, short-lived HttpOnly challenge cookies tie proofs to the browser. PostgreSQL prevents challenge reuse and stores authenticators' public keys and counters. Auth.js Credentials issues the existing JWT session after a verified assertion and reloads DB access on the next request. [SimpleWebAuthn server](https://simplewebauthn.dev/docs/packages/server)

---

## 5. Internationalization & RTL

- Locales `en`, `ar`. An active profile is authoritative; before login, use a valid preference cookie, then negotiate `Accept-Language`, then English. Theme follows the profile or device cookie, defaulting to `SYSTEM`; preserve that choice rather than storing the resolved light/dark appearance.
- `PATCH /api/me/preferences` accepts a strict, nonempty locale/theme patch for the authenticated actor only. Require same-origin JSON requests, keep responses uncached and mirror cookies only after the active-user update succeeds. Anonymous choices write device cookies only. Client translations/direction/theme update immediately, failures roll back with Retry, and a server refresh reconciles the profile without a full document reload.
- `GET /api/me/project-view` reads the signed-in person's preferred Project view. `PATCH` saves a same-origin `{projectView: "LIST" | "BOARD"}` choice. The additive account preference defaults to List and applies across projects and devices.
- A fixed, credential-free head script resolves System before paint; the client follows later OS changes. Font subsets and brand icons are local. Welcome is implemented in P0-07 using the existing onboardedAt field; full Settings remains P1-12.
- `<html lang dir>` set in the root layout from the locale.
- All UI strings in `messages/*.json` with ICU syntax. **No hardcoded user-facing strings** (lint rule `no-literal-strings` for JSX text in `src/app`, `src/components`, `src/features`, with an allowlist for symbols).
- Dates/numbers via `Intl` with `numberingSystem: "latn"`; relative times via `Intl.RelativeTimeFormat`.
- Tailwind logical classes only; `tools/check-rtl-classes.mjs` fails CI on `ml-`, `mr-`, `pl-`, `pr-`, `left-`, `right-`, `text-left`, `text-right`, `rounded-l*`, `rounded-r*`, `border-l*`, `border-r*`, `float-left/right`, `space-x-reverse`, `flex-row-reverse`.
- Directional icons use the `DirectionalIcon` wrapper (adds `rtl:-scale-x-100`).
- Email templates exist in both languages with correct `dir`.
- Search normalizes Arabic (alef variants, yaa, taa marbuta, tatweel, diacritics) on both stored `searchText` and the query. PostgreSQL `pg_trgm` indexes support text matching, and current active display names also match task owners. The no-store search endpoint binds the request to the signed-in actor and checks the visibility of accepted tasks and recent items (D-81).

---

## 6. Notifications delivery

- `notify(event)` in `src/server/notify` decides recipients and channels per `05-data-model-and-rules.md` §7 and writes deduplicated in-app `Notification` rows. The `digest` job writes a recipient-only reminder that opens the authenticated daily digest on My Day. Push delivery follows its own quiet-hours rules.
- Digest clients send `x-mahamm-reminder-details: 1` for wait labels. Notification clients send `2` to also receive stale requester notices. An open tab from an earlier release continues to receive its original response shape until refresh. Its notification counts and read actions use the same set of notices as its feed.
- Event template batches keep their underlying request membership. The tray, badge and phone scheduler check for a current shared pending request for that recipient. The batch phone queue uses its own hold date so older scheduler processes continue to handle their existing notices during deployment.
- **Push:** VAPID keys in env (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`). The authenticated device API exposes the public key. Each subscription is scoped to the signed-in account. Provider 404/410 responses delete that device's subscription. On iPhone or iPad, web push works after adding the app to the Home Screen (iOS/iPadOS 16.4+). A user tap starts the permission flow. [WebKit Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
- **Push actions** (stale nudge "Still on it / Blocked / Done"). The worker checks the current account before showing a recipient's details and when a notification is opened. Signed actions work on the registered device after the session expires. The service worker posts Still on it and Done as bounded same-origin JSON to `/api/push/action` with a signed 24-hour device-bound token and without a session cookie. The action and its single-use claim commit together under the active task owner. Operations forwards the shared `PUSH_ACTION_SECRET` to the signing job with a Railway variable reference. Blocked opens the authenticated reason form in Task Detail. Browsers that display two actions show Still on it and Done. [Chrome notification actions](https://developer.chrome.com/blog/notification-actions)
- **Optional email (D-78, D-79):** an independently configured sender would use Exchange Online's scoped `Application Mail.Send` role for one shared mailbox. An unscoped Entra `Mail.Send` grant would add tenant-wide access. The admin send test accepts work-address delivery when the web service is configured. The live digest and its reminders run entirely in Mahamm. [Exchange application RBAC](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac)

---

## 7. Scheduled jobs on Railway

- A second Railway service from the same repo, start command `pnpm jobs:tick`, cron schedule `*/5 * * * *` (UTC). The process runs due jobs and **exits** (Railway skips a run if the previous one is still running).
- `tick.ts` loads settings + holidays once, computes business "now", runs each job's `isDue(now)` and executes with a `JobRun` row (`runKey` unique) for idempotency.
- The tick records rule failures with `JobRun.ok = false`. The previous Bahrain calendar day’s failed runs are summarized once per active admin, with counts only. An explicitly configured jobs mailer can deliver the summary. Mahamm shows the summary in the notification tray when email is unavailable (D-90). Admin › System shows the latest heartbeat and up to 49 recent scheduled rule runs. Run keys, diagnostic payloads and per-device attempts stay on the server.
- Weekly Summary publishes one durable `WeeklySummary` per Bahrain week in the same transaction as its `JobRun` checkpoint and generic tray notices. Current Overview permission and shared-task filters apply before presentation. `GET /api/overview/weekly-summary` is private and uncached. The report remains available when the job history is pruned.

---

## 8. PWA

- `app/manifest.ts` supplies the localized name, start URL, standalone display mode and the 192, 512 and maskable Mahamm icons generated from the brand identity. The viewport theme follows the active preference.
- `public/sw.js` handles push and shares the IndexedDB capture queue with the app. Browsers that expose Background Sync can replay queued captures after reconnecting. The foreground app also replays on reconnect, focus and reopening online. A fresh authenticated account check precedes replay. Only the queued task input and its draft remain on the device.
- Install prompts appear in Welcome step 3 when the browser supplies an install event. A button tap opens the native prompt. iOS shows Home Screen instructions. [Install prompt lifecycle](https://web.dev/articles/customize-install) · [Background Sync](https://wicg.github.io/background-sync/spec/)

---

## 9. Environments, deployment, backups

| Environment | Where | Notes |
|---|---|---|
| Local | `docker compose up db` + `pnpm dev` | Seeded data, `AUTH_TEST_MODE=1` available |
| CI | GitHub Actions with Postgres service container | Runs everything in §11 |
| Production | Railway project "mahamm" | Web service, Postgres, cron service, bucket |
| Staging (optional, later) | Railway environment | Only if the team wants pre-release testing; costs extra |

- **Deploy:** push to `main` → Railway's native GitHub integration waits for CI → build the connected revision → `pnpm db:migrate:deploy` before web/jobs activation → web health check. Current infrastructure is `.railway/railway.ts`; secrets stay in provider variables. No Actions deployment credential is required. Both web and jobs verify migrations because their native builds can finish independently; large migrations require a controlled rollout rather than assuming service order. Migrations must be backward-compatible with the previous release (expand → migrate → contract).
- **Health:** `GET /api/health` checks DB connectivity; Railway health check uses it.
- **Backups (mandatory before Phase 1 rollout):**
  1. D-48: the user chose to keep Hobby after Railway rejected native volume backups as Pro-only. Encrypted nightly dumps and verified scratch restores replace the original daily/weekly volume-backup requirement; no subscription upgrade is authorized.
  2. Nightly `pg_dump` (custom format, compressed, client-side AES-256-GCM encrypted) by a small Railway cron service, uploaded to a private Railway storage bucket, kept 30 days by prefix-scoped pruning only after uploaded bytes are downloaded and verified.
  3. **Restore drill**: restore the latest dump into a scratch database and spot-check rows. Document the steps in `docs/runbook.md` (Codex writes it in Phase 0). Repeat quarterly.
- Railway plan: Hobby to start if one person manages deployments; Pro if several developers need dashboard access (check current Railway terms).

---

## 10. The AI slot (reserved, off by default)

- `src/ai/provider.ts` defines:
  ```ts
  export interface AiProvider {
    summarizeWeek(input: WeeklySummaryData, locale: "ar" | "en"): Promise<string | null>;
    suggestCaptureFields?(text: string, ctx: CaptureContext): Promise<Partial<ParsedCapture> | null>;
  }
  ```
- `NoopProvider` returns `null` for everything; callers always fall back to deterministic logic (templates, rule parser). `AI_PROVIDER=none` by default.
- Rules for any future provider: optional, never blocks a user action, never the only source of a number shown to management (numbers always come from the database), private tasks never sent, timeouts ≤ 5 s with fallback.

---

## 11. Quality gates (CI must pass before merge)

1. `pnpm lint` (ESLint incl. no-literal-strings, import order) and `pnpm format:check`
2. `pnpm typecheck` (strict, no `any` without a comment explaining why)
3. `node tools/check-contrast.mjs`
4. `node tools/check-rtl-classes.mjs`
5. `pnpm test` (unit + integration with coverage thresholds: `src/lib` ≥ 95%, `src/server/services` ≥ 85%)
6. `pnpm build`
7. `pnpm e2e` (journeys J1–J10 in `en` and `ar`; axe: zero serious/critical violations; visual snapshots for My Day, Inbox, Task detail, Overview, Review in light/dark × ar/en)

## 12. Security & privacy

- All authorization server-side through `permissions.ts`; integration tests prove a member can't read, list, count, search or receive notifications about others' private tasks.
- Security headers: CSP (self + Google Fonts if used at runtime; prefer `next/font` self-hosting), HSTS, `X-Content-Type-Options`, `Referrer-Policy`, frame-ancestors none.
- Markdown sanitized; no `dangerouslySetInnerHTML` except the sanitized renderer.
- Secrets only in Railway variables. `.env.example` documents every variable. The authenticated device API shares the VAPID public key at runtime.
- Audit trail: `Activity` table is append-only (no update/delete paths in code).
- Data retention: tasks kept indefinitely; notifications older than 180 days pruned; deactivated users keep their history (shown as "Former member"). Keep the original notice recipients for a block that is still open, as unblock notices use that audience (§7 in `05-data-model-and-rules.md`).
- Dependency updates: Renovate or Dependabot weekly, grouped.

## 13. Performance budgets

| Metric | Budget |
|---|---|
| Feedback on any tap/click | < 100 ms (optimistic UI) |
| My Day first load on a mid-range phone, 4G | < 2.0 s to usable |
| Route JS (My Day) | < 200 KB gzipped |
| API p95 | < 300 ms |
| Capture: keystroke → chips updated | < 16 ms (parser runs client-side, pure) |

## 14. Observability

- pino JSON logs with request id and user id (never task titles of private tasks).
- `/api/health` reports database readiness. Admin › System shows the version, release revision when available, web process start time, recent scheduled job states, and tests for push on the current device and optional email to the signed-in admin.
- Optional later: Sentry free tier for frontend errors.
