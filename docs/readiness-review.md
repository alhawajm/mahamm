# Mahamm readiness review · 9 November 2026

Preparation notes from reviewing the original 24 project files and the complete supplied `Ra'edat Brand Guidelines.pdf`. The user has since confirmed the name and Montserrat choice, delegated Figma-first design, and authorized infrastructure preparation; those decisions are recorded in `08-decisions-log.md` (D-22 to D-25). This document separates confirmed preparation decisions from remaining proposals and does not replace the specifications or resolve other open product decisions. Application implementation has not begun.

Project root: `C:\Users\mohamed.yusuf\Desktop\Software Development\Mahamm\mahamm-codex-package\mahamm`.

## Product understanding

1. Mahamm is Raedat's internal task tool for a team described as ten people in Bahrain.
2. Its main problem is lost verbal requests and unfinished work accumulating without decisions.
3. Capture must take under ten seconds on a phone, using a deterministic Arabic/English parser.
4. Requests to others normally go to their Inbox for acceptance, decline, merge, or clarification.
5. Accepted tasks require one accountable owner and a due date.
6. Daily planning declares what someone intends to work on; task progress is visible to teammates.
7. Tasks close as Done or Dropped with a reason; weekly rollover increases a counter without moving dates.
8. Sunday review makes explicit decisions about late, blocked, and repeatedly rolled-over work.
9. Management receives an overview and template-generated summaries; private tasks remain owner-only.
10. Both languages, both themes, phones, desktops, and keyboard use are first-class. Surveillance and external AI calls are excluded from v1.

The business clock uses `Asia/Bahrain`, UTC storage for instants, Sunday–Thursday working days, and the Holiday table. The fixed October 2026 dates in examples and tests are test fixtures, not the application's live date.

## What exists

The original package contains instructions, README, eight specification documents, four prompt templates, seven SVG assets, design tokens, and two Node checkers. There is no application source, package manifest, lockfile, Prisma schema, Docker Compose configuration, or CI workflow. No Git repository existed in this folder at the initial review. The private remote repository [alhawajm/mahamm](https://github.com/alhawajm/mahamm) has now been created and verified. Local Git is initialized on `main` with that `origin`; `.gitignore` excludes build/dependency output, local environment secrets, logs, and `design/.local/` while allowing `.env.example`.

Read-only local tooling checks found Node v24.14.1, Git 2.53.0.windows.2, and Docker CLI/engine v29.5.3. Docker is running. `pnpm` was not on PATH. These observations do not establish framework or dependency compatibility; stable supported versions must be verified before scaffolding.

Prompt files were reviewed as reusable templates. Their example instructions to implement features, create PRs, or wait for approval were not executed as the user's current request.

## Brand review

The supplied PDF is a single tall visual-identity sheet. Both its extracted text and its complete rendered page were inspected.

| Element | Confirmed identity |
|---|---|
| Purple | `#5818D3` |
| Orange | `#F6861F` |
| Black | `#0F0F0F` |
| Arabic type | Tajawal |
| English type | Gotham |
| Main logo | Bilingual Arabic/Latin wordmark with an orange chevron |
| Variations | Purple wordmark, white wordmarks on purple/black, solid and outline chevron variants |
| Favicon | Purple circle with orange chevron |
| Supporting graphics | Flowing purple/orange contour lines and a texture image |

The seven SVGs in `design/brand/` match the guide's motifs and are path-based vectors, with no embedded fonts, raster assets, scripts, or external references. Existing PDF-derived assets are a usable starting point; original designer masters remain preferred, as already recorded in Q-10.

The guide establishes the identity. The calm app layout, accessible semantic status colors, light/dark tokens, limited orange usage, and placement of brand graphics are Mahamm-specific rules in `04-design-system.md`, rather than additional claims about the PDF.

Preserve these application rules:

- One leading purple action, quiet surfaces, hairline borders, and no resting card shadows.
- Orange for capture, event marks, celebrations, and brand surfaces; black content on orange.
- Contours at low emphasis on brand surfaces, away from working lists. The marketing texture is excluded from app UI.
- Logical CSS and selective icon mirroring; logos and numbers retain their orientation.
- Tajawal Arabic with 1.7 line height; Montserrat is now the user-confirmed English/digit font (D-23). Gotham web licensing remains unknown.
- Semantic tokens, bilingual strings, bidi isolation, 44 px interaction targets, and complete loading/empty/error/offline states.

## Verification and limits

- `node tools/check-contrast.mjs` passed all 76 enumerated color-pair checks: 38 in each theme.
- OS-selected dark mode and forced dark mode currently contain the same 46 override values.
- `node tools/check-rtl-classes.mjs` exited successfully, but `src` is absent. The script suppresses missing-directory errors at line 56, so this does not validate a rendered Arabic interface.
- Contrast coverage is a fixed list of static hexadecimal pairs. It does not establish accessibility of rendered components, alpha overlays, interaction states, typography, or every background combination.
- Claims of pairwise color-vision separation for chart colors are not verified by either supplied checker. Labels and table alternatives remain required.
- Inline physical CSS properties in TSX are outside the RTL checker's raw-CSS checks.
- Application lint, typechecking, build, integration, e2e, keyboard, and axe checks are not yet available because the application has not been scaffolded.

## Confirmed preparation decisions and open questions

| Topic | Evidence / mismatch | Status / direction |
|---|---|---|
| Design workflow | `07-build-plan.md` makes D-01 a prerequisite for P0-06 and D-02 for P1-03. | Confirmed: Codex leads Figma-first design preparation, emphasizing a simple, uncluttered experience for staff with little technical experience (D-24). |
| Name and font | Q-01/Q-11 are resolved by D-22; Gotham licensing under Q-09 remains unknown. | Confirmed: Mahamm · مهام, with Tajawal Arabic and Montserrat English/digits (D-22/D-23). |
| Executive assignment | The original table/acceptance rule conflicted with D-07's executive exception. | Resolved 10 November by user-delegated D-40: managers/executives/admins share explicit direct assignment; ordinary capture remains Inbox, including priority-marked pending Chairman requests. |
| Visibility of workload | The product restricts personal numbers to self/management, but capture autocomplete and the everyone-accessible weekly review expose per-person workload. | Define exactly which counts members can see, including exceptions during group review. Preserve owner-only privacy for private tasks throughout. |
| Infrastructure | User confirmed no Mahamm GitHub, Entra, or Railway resources existed and authorized their creation. | Private [alhawajm/mahamm](https://github.com/alhawajm/mahamm) created and verified (D-25). Entra and Railway preparation are tracked separately; their creation is not established by this review. |

Other mismatches to resolve before their affected tasks:

- **P0-01 scope:** its fresh-clone requirement references commands for migrations, seeds, and jobs whose implementation belongs to P0-02 and P0-08. Proposed scope is meaningful scaffold checks first, with database/job functionality proven in the named tasks.
- **Avatar phase:** architecture section 4 says Phase 2; active D-17 and P3-07 say Phase 3.
- **Fonts:** validate actual mixed-script glyph selection when wiring `next/font`; subset configuration alone should not be treated as visual proof.
- **Design consistency:** chart segment order differs within the design-system document; the Inbox prompt describes primary Accept buttons on every card despite the one-primary-action rule. Small visual button sizes also need explicit 44 px hit areas.
- **RTL fields:** `dir="ltr"` plus `text-align: start` uses the field's own direction, so it does not itself place email text at the right in an Arabic layout. Specify field positioning and content alignment separately.
- **Task descriptions:** the screen spec mentions rich text, while active D-18 explicitly specifies a Markdown textarea with sanitized rendering.
- **Arabic display names:** the schema has `nameAr`, but onboarding/profile do not clearly define where users edit it.
- **Template permissions:** the permissions table gives managers template editing, while Settings lists Templates under Admin only.
- **Template ownership:** J10 allows owners to be left unset, but `Task.ownerId` is required. Choose drafts, provisional ownership, or an explicit unassigned representation before P3-05.
- **Parser clock:** standalone-time rules require current time, but the documented parser context supplies only a business date. Add an explicit injected instant/time contract before P0-09.
- **Parser lone `!`:** the golden example expects NORMAL priority, despite `!` mapping to HIGH. Clarify title-empty fallback semantics before parser implementation.
- **Declined requests:** several metric definitions exclude PENDING without clearly excluding DECLINED. Define accepted-work predicates consistently.
- **Split/review behavior:** define the original task's closure on Split, who may approve/return review, and how an assigned unblocker is represented.
- **Seed people:** nine named seed users are listed despite the ten-person company description. Persona names are explicitly placeholders, so real accounts should be confirmed before rollout.

The remaining findings are unresolved review notes, not changes to the behavior contract. Record further actual decisions in `08-decisions-log.md` when confirmed.

## Proposed first implementation task: P0-01

Only begin implementation when the user requests that next step. Work one build-plan ID at a time and restate its acceptance criteria.

Proposed files and responsibilities:

| Group | Deliverable |
|---|---|
| Project | `package.json`, pinned pnpm version and lockfile, strict TypeScript, Next.js configuration |
| Code structure | Minimal `src/app` scaffold and directories from `06-architecture.md` section 2 |
| Styling | Token import in `src/app/globals.css`; Tailwind color/spacing/radius/type/motion mappings |
| Static quality | ESLint, Prettier, literal-string checks, explicit guards against palette/raw UI colors and physical directional classes |
| Local services | `docker-compose.yml` with PostgreSQL 16; `.env.example` with documented variable names and no credentials |
| CI | `.github/workflows/ci.yml` running applicable lint, format, type, contrast, RTL, test, and build gates; documented initial e2e placeholder only |

Verification plan:

1. Verify current official dependency documentation and compatibility, then pin the selected versions.
2. Install dependencies with pnpm and prove a clean installation from the lockfile.
3. Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, meaningful available tests, and `pnpm build`.
4. Run both provided checkers against real scaffold source.
5. Deliberately introduce temporary `bg-blue-500` and `ml-4` probes, prove each guard fails, and remove the probes.
6. Validate the Postgres Compose configuration. Schema/migration/seed behavior belongs to P0-02 under the proposed scope boundary.
7. Run the GitHub workflow after a repository is connected; local green checks alone do not establish green hosted CI.

Removing Tailwind's default palette can leave invalid classes silently unstyled. An explicit failing guard is necessary to meet the palette-class acceptance criterion.

## Preparation sequence and external dependencies

1. Complete the authorized Figma-first design and infrastructure preparation; the name and font choices are confirmed (D-22 to D-25).
2. Confirm the P0-01 boundary and verify versions; scaffold and establish CI.
3. Continue Phase 0: schema/seed, clock helpers, authentication/permissions, i18n/theme/fonts, UI kit and shell, deployment/backups, parser. D-01/D-02 feed the UI work.
4. Deliver the core loop in Phase 1, then pilot with the tech team for the specified two weeks.
5. Add the discipline engine for marketing, then management views and the full company rollout, using each phase's documented gate.

Before P0-08 deployment: GitHub repository, Railway resources, Microsoft tenant/sign-in app, redirect URL/domain, initial admin identities, backup destination, and a recorded restore drill.

Before P1-11 email: agreed shared mailbox (current Q-03 default `tasks@raedat.bh`), separate mailer registration, admin consent, and sending restricted to the agreed mailbox. Verify the current Microsoft configuration approach when implementing it.

Before rollout: named maintainer, real user identities, native Arabic copy review, official holidays when reminder rules need them, and the required physical-device/manual checks. Hosting price estimates and platform-specific behavior in the package have not been externally revalidated during this source review.

Passwords, client secrets, and private keys belong in local/server secret configuration, not this document or chat.
