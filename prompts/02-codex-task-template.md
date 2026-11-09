# Codex · Task prompts

Use one prompt per task ID from `docs/07-build-plan.md`. One task = one branch = one pull request. Keep the same Codex thread for a phase so it keeps context; start a new thread per phase.

---

## The template

```
Task: <ID> · <title> (docs/07-build-plan.md)

Context to read first: AGENTS.md, docs/07-build-plan.md (<ID>), and <the specific docs sections for this task>.
Figma (if UI): <link to frames, or "none">

Do:
- Restate the acceptance criteria for <ID> as a checklist.
- Implement only what <ID> requires. If something outside scope seems needed, list it under "Follow-ups" instead of building it.
- Write tests first for business rules (fixed clock: Wed 28 Oct 2026 10:00 Asia/Bahrain).
- Run: pnpm lint, pnpm typecheck, pnpm test, pnpm build, node tools/check-contrast.mjs, node tools/check-rtl-classes.mjs, and the e2e specs related to this task in en and ar.
- Open a PR titled "<ID>: <title>" and reply using the "When you finish" format in AGENTS.md §5.

Constraints that matter most for this task:
- <1–3 bullets, e.g. "Private tasks must never appear in counts", "Mirror chevrons in RTL", "Parser must stay pure">
```

---

## Ready-made prompts for the first task of each phase

### Phase 0 · P0-01
```
Task: P0-01 · Repository scaffold & CI (docs/07-build-plan.md)

Context to read first: AGENTS.md, docs/06-architecture.md §1, §2, §11, docs/04-design-system.md §2–4, design/tokens.css, tools/*.

Do:
- Restate the acceptance criteria for P0-01 as a checklist.
- Scaffold Next.js (App Router) + TypeScript strict + pnpm with the exact folder layout in docs/06 §2 (empty placeholder files are fine).
- Tailwind: map colors, spacing, radius, font sizes, shadows and durations to the CSS variables in design/tokens.css (import tokens.css from src/app/globals.css). Remove the default Tailwind color palette so classes like bg-blue-500 fail.
- ESLint + Prettier, including a rule that flags literal JSX text in src/app, src/components and src/features.
- docker-compose.yml (Postgres 16), .env.example with every variable named in docs/06.
- GitHub Actions workflow running every gate in docs/06 §11 (e2e job can be a placeholder that passes).
- Prove: fresh clone works with the commands in AGENTS.md §1; a sample bg-blue-500 fails; a sample ml-4 fails check-rtl-classes (show the output, then remove the samples).

Constraints that matter most:
- Don't add any library not listed in docs/06 §1 without justification.
- Keep the diff to scaffolding only; no features.
```

### Phase 1 · P1-01
```
Task: P1-01 · Task service (docs/07-build-plan.md)

Context to read first: AGENTS.md, docs/05-data-model-and-rules.md §2, §3, §5, §8 (activity types), docs/06 §2–3.

Do:
- Restate the acceptance criteria as a checklist.
- Implement src/server/services/taskService.ts with: create, update fields, changeStatus (all transitions in docs/05 §5.1), setBlocked/unblock, sendForReview/approve/returnWithChanges, drop/reopen, creator delete window. Every mutation takes (actor, input, clock), checks permissions via can(), appends Activity, and updates lastActivityAt.
- Thin API routes under /api/tasks with zod schemas.
- Integration tests: every allowed transition, every forbidden transition, permission matrix rows that touch tasks, Activity rows written, private-task invisibility for other users (404 not 403).

Constraints that matter most:
- No business logic in route handlers.
- PENDING tasks follow docs/05 §5.2 (implemented fully in P1-04, but the service must not let PENDING tasks change status).
```

### Phase 2 · P2-01
```
Task: P2-01 · Jobs runner (docs/07-build-plan.md)

Context to read first: AGENTS.md, docs/05 §1, §4, §7, §8, docs/06 §6–7.

Do:
- Restate the acceptance criteria as a checklist.
- Build src/server/jobs/tick.ts: load settings + holidays, compute business now (clock or --now flag), run each registered job whose isDue(now) is true inside a JobRun with a unique runKey; catch and record failures; exit with code 0 unless the runner itself crashed.
- Implement quiet hours + held push delivery (deliverHeldPush) and the daily failure summary email to admins.
- Add a test harness that simulates a full week (Sun 25 Oct → Sat 31 Oct 2026, one tick every 5 minutes) and asserts each job ran exactly the expected number of times, including the Friday 00:05 rollover slot (the rollover job itself is P2-04; register a stub).

Constraints that matter most:
- Railway cron runs in UTC; all decisions use business time (Asia/Bahrain).
- Every job must be safe to run twice.
```

### Phase 3 · P3-01
```
Task: P3-01 · Metrics (docs/07-build-plan.md)

Context to read first: AGENTS.md, docs/05 §2 (visibility), §9, docs/04 §10.

Do:
- Restate the acceptance criteria as a checklist.
- Pure formula functions in src/lib/metrics.ts (no I/O) + query layer in src/server/services/statsService.ts.
- Extend the seed with deterministic 12-week completion history if needed.
- Tests: each metric with hand-computed expected values from the seed; private tasks excluded for non-owners; PENDING excluded; on-time uses the due date as it was at completion (read from Activity DUE_CHANGED history).

Constraints that matter most:
- Numbers shown to management always come from the database, never estimated.
```
