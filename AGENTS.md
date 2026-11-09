# AGENTS.md — Instructions for Codex (and any coding agent)

You are building **Mahamm**, an in-house task management app for **Raedat (رائدات)**, a ten-person company in Bahrain. The UI follows Raedat's brand (purple, orange, black; Tajawal + Gotham/Montserrat); assets are in `design/brand/`. Read this file fully before every task. It is short on purpose; the details live in `docs/`.

## 0. Before you write any code

1. Read the docs relevant to your task. Always: `docs/01-product-spec.md` (principles + scope). Then as needed:
   - Journeys: `docs/02-user-journeys.md`
   - Screens: `docs/03-screens.md`
   - Visual design: `docs/04-design-system.md` + `design/tokens.css`
   - Data, rules, parser, notifications: `docs/05-data-model-and-rules.md`
   - Stack, structure, infra: `docs/06-architecture.md`
   - What to build now: `docs/07-build-plan.md`
   - Past decisions: `docs/08-decisions-log.md`
2. Work on **one task ID from the build plan at a time** (e.g. `P1-04`). Restate its acceptance criteria before starting.
3. If the docs are ambiguous or contradict each other, **stop and ask** in your response. Do not invent product behavior.

## 1. Commands

```bash
pnpm install
docker compose up -d db        # local Postgres
pnpm db:migrate                # prisma migrate dev
pnpm db:seed                   # deterministic seed (see docs/05 §10)
pnpm dev                       # http://localhost:3000 (AUTH_TEST_MODE=1 enables test sign-in)
pnpm lint && pnpm format:check
pnpm typecheck
pnpm test                      # vitest: unit + integration (needs db)
pnpm e2e                       # playwright, both locales
pnpm jobs:tick                 # run the scheduler once (uses real clock; pass --now=ISO to simulate)
node tools/check-contrast.mjs
node tools/check-rtl-classes.mjs
```

## 2. Definition of done (every task)

A task is done only when **all** are true:
- [ ] Acceptance criteria of the task ID are met and listed in your summary with how you verified each.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` pass. For UI tasks, the related `pnpm e2e` specs pass in **both `en` and `ar`**.
- [ ] New business logic has unit tests; new rules use the injected clock, never `new Date()` inside logic.
- [ ] New UI works in: light + dark, LTR + RTL, phone (375 px) + desktop (1440 px), keyboard only.
- [ ] No hardcoded user-facing strings; both `messages/en.json` and `messages/ar.json` updated (mark Arabic strings you're unsure about with a `// TODO(ar-review)` note in your summary, not in the JSON).
- [ ] No raw colors, no Tailwind palette colors (`bg-blue-500`), no physical left/right classes. Tokens and logical classes only.
- [ ] Permissions enforced in services via `src/server/auth/permissions.ts`; private tasks never leak (add an integration test if you touch any query returning tasks).
- [ ] Docs updated if behavior changed (and a line added to `docs/08-decisions-log.md`).
- [ ] Small, focused diff. One task ID per pull request. PR title: `P1-04: Inbox accept/decline`.

## 3. Hard rules

**Product**
- Every accepted task has exactly one owner and a due date. Closing requires Done or Dropped-with-reason.
- No surveillance features: no time tracking, no "last seen", no activity monitoring, no leaderboards.
- No paid AI or external AI calls. The AI slot (`src/ai`) stays on `NoopProvider`.
- Don't add features, settings or screens that aren't in the docs. Propose them in your summary instead.

**Code**
- TypeScript strict. No `any` without a one-line justification comment.
- Layering: UI → `/api` route (thin, zod-validated) → `src/server/services` (all business logic + permission checks) → Prisma. Pure helpers in `src/lib` (no I/O).
- Time: business time zone `Asia/Bahrain`; store UTC; due dates are `date` columns; use `src/lib/time.ts` helpers only. Work week Sun–Thu; respect the `Holiday` table.
- Jobs are idempotent (`JobRun.runKey`, `Notification.dedupeKey`). Assume every job runs twice.
- Optimistic UI for task mutations via TanStack Query with rollback + toast on failure.
- Accessibility: semantic HTML, labels on icon buttons, visible focus, 44 px touch targets, no color-only meaning.
- Use shadcn/ui primitives restyled with tokens; don't add another component library.
- Don't add dependencies casually. If you need one not listed in `docs/06-architecture.md` §1, justify it in your summary.

**Design**
- Follow `docs/04-design-system.md`. One primary (purple) action per screen; brand orange only in the places listed in §2.2. Calm: hairline borders, no shadows at rest, color only for meaning.
- Use the exact components and states described. Empty, loading (skeletons), error and offline states are part of every screen.
- Arabic: `line-height` 1.7, weight 700 only for headings/big numbers (Tajawal has no 600), no italics. User content uses `dir="auto"`. Wrap inserted names in `<bdi>`.
- Directional icons (arrows, chevrons) mirror in RTL via `DirectionalIcon`; never mirror checkmarks, ×, clocks, numbers, logos.

**Data safety**
- Migrations are additive and backward-compatible. Never drop or rename columns in the same release that stops using them.
- Never write to `Activity` except by appending.
- Never log private task titles or descriptions.

## 4. Testing conventions

- Unit tests next to pure code in `tests/unit/**`; the capture parser golden table in `docs/05 §6.6` is a test file verbatim (`tests/unit/capture.golden.test.ts`).
- Integration tests use a real Postgres (CI service container) and a fixed clock: **Wednesday 28 Oct 2026, 10:00 Asia/Bahrain**.
- E2E: one spec per journey (`tests/e2e/j02-capture.spec.ts` …), parameterized over `["en", "ar"]`. Use seeded personas and `AUTH_TEST_MODE`.
- Visual snapshots only for the screens listed in `docs/06 §11`.

## 5. When you finish a task, reply with

1. Task ID and one-sentence summary.
2. Acceptance criteria checklist with how each was verified.
3. Files changed (grouped).
4. Anything you were unsure about, Arabic strings needing review, and suggested follow-ups (not implemented).
