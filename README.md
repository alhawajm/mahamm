# Mahamm (مهام) · Project Package for Codex

An in-house, bilingual (Arabic/English) task tool for Raedat's ten-person team, in Raedat's brand, designed so that **nothing silently piles up**. This package is everything Codex and your design team need to build it.

## Preparation checkpoint · 12 November 2026

Name and app fonts are confirmed: **Mahamm · مهام**, **Tajawal + Montserrat**. Design preparation has begun for a simple interface aimed at staff with little technical experience.

- [Setup progress](docs/setup-progress.md): private GitHub repository, hosted Railway application and recovery evidence, Figma foundations, and verified Microsoft company sign-in.
- [Simple My Day review](http://localhost:3000/dev/preview): during `pnpm dev`, one focused staff-facing preview with sample tasks and a single-field Add task example. [Review images](design/review/simple-preview/README.md) cover both languages/themes on phone and desktop.
- [Readiness review](docs/readiness-review.md): specification findings, unresolved behavior decisions, and the proposed P0-01 implementation boundary.

The **P0-01 scaffold/CI, P0-02 database schema/seed, P0-03 time/clock, P0-04 authentication/permissions, and P0-05 language/fonts/theme foundations are implemented**. Follow [development setup](docs/development.md) to install, migrate and seed local Postgres, and run the app/checks. Validation notes cover the [database](docs/p0-02-validation.md), [calendar](docs/p0-03-validation.md), [authentication](docs/p0-04-validation.md), and [presentation preferences](docs/p0-05-validation.md). Real company Microsoft sign-in and the approved active ADMIN bootstrap are verified locally. Language and appearance now switch live and persist to the signed-in profile; anonymous choices stay on the device. Phase 1 task features follow the milestones below; P0-08 hosting and backups are deployed. Figma's Starter tool allowance was reached after the foundation/component work; local review continues under D-43. D-01/D-02 remain in progress.

**P0-06 adds the reusable UI kit**, with its [validation record](docs/p0-06-validation.md). During `pnpm dev`, open the [simple My Day preview](http://localhost:3000/dev/preview). Language/theme are under Preview options; adding or completing samples changes only this preview and reload resets it. The old `/dev/components` link opens this same review. Developers inspect all component states through `/dev/components?allStates=1`; these routes return 404 in production.

**P0-07 adds the application shell and entry journey.** [Open Mahamm locally](http://localhost:3000/) during `pnpm dev`: company sign-in leads first-time users through language and appearance setup, then into the responsive navigation. Completed users return straight to My Day. [Validation and scope](docs/p0-07-validation.md) cover permission guards, onboarding persistence and the truthful route placeholders. Working task-entry/filtering UI and notification delivery remain their later milestones.

**P0-08 has a working [hosted application](https://web-production-ba935f0e.up.railway.app), real company sign-in, five-minute heartbeat and verified encrypted-backup restoration.** The user retained Hobby; encrypted nightly dumps with 30-day retention replace Pro-only volume backups. Long account names now remain contained across phone/rail/sidebar layouts. [Operational evidence](docs/p0-08-validation.md) and the [runbook](docs/runbook.md) record verified operations and CI-gated native GitHub deployments. Final release identifiers are in PR11.

**P0-09 adds the deterministic English/Arabic capture engine.** It returns inferred fields, exact source ranges, unresolved choices and weekend/holiday warnings without network calls or saving data. [Parser validation](docs/p0-09-validation.md) records the verbatim examples, extra cases and sub-millisecond benchmark (`pnpm check:capture`). The capture interface remains P1-03, and task-service progress is recorded below; this parser milestone does not replace the current route placeholders.

After delivery of the simplified [foundation review](docs/phase-0-review.md), the owner authorized Phase 1 continuation (D-57). [P1-01a task persistence, permissions and audit](docs/p1-01a-validation.md) is complete and published through [PR15](https://github.com/alhawajm/mahamm/pull/15), with passing PR/main CI and deployment health. It provides backend create/read-by-ID/update/delete APIs.

[P1-01b lifecycle, blocking and review](docs/p1-01b-validation.md) is implemented and locally verified, including static/unit/database/build gates and production/auth browser/API checks. Both task-service parts are available; final CI and deployed-revision evidence belongs in their task PR handoffs. Task-entry UI will connect to the API in P1-03, with views and notification delivery in their named milestones. The approved [lifecycle/privacy rules](docs/p1-01-readiness.md) include creator-and-owner-only Make private (D-58). The [Double Diamond loop](docs/ux-method.md) keeps owner feedback, desk research and future staff testing distinct; unfinished Figma deliverables remain tracked separately.

[P1-02a project service, metrics and API](docs/p1-02a-validation.md) is complete and published through PR17. [P1-02b project screens](docs/p1-02b-validation.md) are implemented with automated QA complete: quiet project rows, progressive forms/filters and accepted-task lists. CI2 passed 2,212 unit/integration and 183 browser/API cases; [PR18](https://github.com/alhawajm/mahamm/pull/18) tracks final-head/publication evidence. This checkpoint does not assert a Projects UI release. P1-03 capture is next. Native Arabic copy review and staff usability/Figma work remain separate.

## What's inside

| File                                 | What it is                                                                                        | Who reads it                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------- | ---------------------------- |
| `AGENTS.md`                          | Standing instructions for Codex: commands, definition of done, hard rules                         | Codex (every task)           |
| `docs/01-product-spec.md`            | Problem, principles, core loop, scope, non-goals, success measures                                | Everyone                     |
| `docs/02-user-journeys.md`           | Personas and 10 step-by-step journeys with targets                                                | Designers, Codex (e2e tests) |
| `docs/03-screens.md`                 | Every screen: purpose, primary action, layout, states                                             | Designers, Codex             |
| `docs/04-design-system.md`           | Principles, palette, type, components, RTL, motion, accessibility, dashboards                     | Designers, Codex             |
| `docs/05-data-model-and-rules.md`    | Entities, permissions, lifecycle, capture parser, notifications, jobs, metrics                    | Codex                        |
| `docs/06-architecture.md`            | Stack, repo layout, auth, email, push, jobs, hosting, backups, quality gates                      | Codex, developers            |
| `docs/07-build-plan.md`              | Phases 0–4, task IDs with acceptance criteria, design track, rollout gates                        | Mohamed, Codex               |
| `docs/08-decisions-log.md`           | Decisions made, open questions, feedback log                                                      | Mohamed                      |
| `design/tokens.css`                  | Color (light + dark), type, space, radius, motion tokens built on Raedat's brand, ready to import | Codex, designers             |
| `design/brand/`                      | Raedat logo lockup, wordmarks, app icon, chevron and contour style elements as clean SVGs         | Codex, designers             |
| `tools/check-contrast.mjs`           | Fails if any color pair drops below WCAG AA                                                       | CI                           |
| `tools/check-rtl-classes.mjs`        | Fails on left/right classes that break Arabic layout                                              | CI                           |
| `prompts/00-design-prompt.md`        | Prompt for an AI design tool, screen by screen                                                    | Designers                    |
| `prompts/01-codex-kickoff.md`        | The very first Codex prompt                                                                       | Mohamed                      |
| `prompts/02-codex-task-template.md`  | Per-task template + ready prompts for each phase's first task                                     | Mohamed / devs               |
| `prompts/03-codex-review-and-fix.md` | Self-review, bug-fix, design-check, Arabic copy prompts                                           | Mohamed / devs               |

## How to use it

1. **This week (Mohamed):** answer the open questions in `docs/08-decisions-log.md` (name, brand colors, mailbox, maintainer), and set up: a GitHub repo, a Railway account, an Entra ID app registration for sign-in, and a shared mailbox for app emails.
2. **Designers:** build the Figma library from `design/tokens.css` (D-01), then use `prompts/00-design-prompt.md` to generate first drafts of the key screens (D-02) and refine them by hand.
3. **Codex:** put this whole package in the repo root, then paste `prompts/01-codex-kickoff.md`. Review its questions and plan before letting it code.
4. **Build phase by phase**, one task ID per prompt using `prompts/02-codex-task-template.md`. Run the self-review prompt on every PR.
5. **Roll out in stages:** tech team after Phase 1, marketing after Phase 2, Chairman and BD after Phase 3. Log feedback in `docs/08-decisions-log.md`.

## The product in 30 seconds

**Capture** a task in one line (`Sponsor list @Sara #Gala Thursday !`) → it lands in Sara's **Inbox** to accept, decline or merge → each morning she **plans her day** in 60 seconds → work is **visible** to the team as it happens → tasks end **Done or Dropped with a reason** → anything unfinished at week's end **rolls over** with a visible counter → the team makes decisions in a **15-minute Sunday review** → management sees a calm **overview** and gets a weekly summary email. Reminders reach people through Outlook and phone notifications. No surveillance, no paid AI, Arabic and English from day one.
