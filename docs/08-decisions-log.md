# 08 · Decisions Log

Every product or technical decision that shapes the build. When something changes, add a new row (don't edit history); mark the old row *Superseded by D-xx*. Codex adds a row whenever a task changes documented behavior.

## Decisions

| ID | Date | Decision | Why | Status |
|---|---|---|---|---|
| D-01 | 2026-10-28 | **Build in-house** rather than buy (Asana, ClickUp, Linear…). | Company preference for owned, customizable tools; no per-seat subscriptions; in-house dev team can maintain it. Trade-off accepted: ongoing maintenance cost. | Active |
| D-02 | 2026-10-28 | **Organize work by project, not department.** Departments are tags. | "Everyone does everything" in a 10-person team; department silos would fight real work. | Active |
| D-03 | 2026-10-28 | **Stack:** Next.js + TypeScript (strict), PostgreSQL, Prisma, Auth.js (Microsoft Entra ID), next-intl, Tailwind + shadcn/ui. | Mainstream stack AI agents handle well; one language front to back; easy to hire for. | Active |
| D-04 | 2026-10-28 | **Hosting on Railway** (web + Postgres + cron + bucket). Estimated USD 10–20/month. | Cheap, simple, managed backups. Hobby plan if one person deploys; Pro if several need access. | Active |
| D-05 | 2026-10-28 | **Gregorian calendar and Western digits (0–9)** in both languages. No Hijri display in v1. | Standard for business in Bahrain; avoids double-date clutter. Revisit if requested. | Active |
| D-06 | 2026-10-28 | **Chart time axes follow reading direction** (newest on the left in Arabic). | Consistency with "everything flows from the start side" in RTL. | Active |
| D-07 | 2026-10-28 | **Executive requests go through the inbox** like everyone's, marked "From Chairman" and sorted first. Managers may assign directly (receiver notified). | Keeps one consistent flow and lets people set honest dates; still prioritizes the Chairman. Change if he prefers direct assignment. | Active (confirm with Chairman) |
| D-08 | 2026-10-28 | **No paid AI in v1.** "Smart" features are deterministic rules; an AI slot (`src/ai`) is reserved, off by default. | No budget for tokens yet; rules are accurate and free. | Active |
| D-09 | 2026-10-28 | **Visibility, not surveillance.** Everyone sees non-private tasks and who's working on what. Personal numbers: self + managers/executive/admin. Private tasks visible only to their owner. No time tracking, no activity monitoring, no leaderboards. | Trust in a small team; avoids gaming numbers. | Active |
| D-10 | 2026-10-28 | **Mutations via REST route handlers + TanStack Query**, not Server Actions. | Clear optimistic-update and rollback pattern; easy to test; consistent for Codex. | Active |
| D-11 | 2026-10-28 | **Notification channels at launch: in-app, Outlook email (Graph), web push.** WhatsApp only in Phase 4 via the official Business Platform. | Team lives in Outlook and is mostly in the office; WhatsApp needs verification and has per-message cost; unofficial tools risk bans. | Active |
| D-12 | 2026-10-28 | **Work week Sunday–Thursday, business time zone Asia/Bahrain.** Holidays maintained by admin. | Local working calendar. | Active |
| D-13 | 2026-10-28 | **Weekly rollover increments a counter; it does not silently move dates.** Decisions happen in My Day and the Sunday review. | Forces explicit decisions; makes slipping visible. | Active |
| D-14 | 2026-10-28 | **Typeface: IBM Plex Sans Arabic** (Arabic + Latin in one family). | Harmonious mixed-script text; free; excellent UI legibility. | Superseded by D-20 |
| D-15 | 2026-10-28 | **Palette: deep Gulf teal primary, warm sand neutrals, pearl-gold accent;** designed dark mode. All pairs WCAG AA (checked by script). | Calm, warm, distinct from Microsoft blue; local character. Replace if company brand colors exist. | Superseded by D-19 |
| D-16 | 2026-10-28 | **Rollout order: tech team (Phase 1) → marketing (Phase 2) → Chairman & BD (Phase 3).** | Find problems with the most technical users first; leadership's first impression is a polished tool. | Active |
| D-17 | 2026-10-28 | **Avatars: initials in Phase 1**, Microsoft photos in Phase 3. | Avoids Graph photo handling early. | Active |
| D-18 | 2026-10-28 | **Description editor: markdown textarea with sanitized rendering**, no WYSIWYG in v1. | Simpler, robust in RTL, fewer dependencies. | Active |
| D-19 | 2026-10-28 | **Palette follows the Raedat brand:** purple `#5818D3` is the primary (actions, focus, In Progress); black `#0F0F0F` is light-mode ink and dark-mode canvas; violet-tinted neutrals; dark-mode purple lightened to `#A68BF7` for readability. Status: Review = blue, Done = green, Warning = gold, Danger = red. All pairs WCAG AA; chart colors pass color-vision checks. | Brand guide supplied by Raedat. Brand purple on near-black is only 2.27:1, so dark mode needs a lighter step. | Active |
| D-20 | 2026-10-28 | **Fonts: Tajawal (Arabic) + Gotham (English), with Montserrat as the free stand-in for Gotham** until a Gotham web license is confirmed. Arabic subset of Tajawal + Latin subset of Montserrat in one stack. | Brand fonts; Gotham's web use needs a paid license; Montserrat is the closest free match. | Superseded by D-23 |
| D-21 | 2026-10-28 | **Brand orange `#F6861F` only for brand moments** (capture "+" button, events, celebrations, brand surfaces), always with black content; never text on light, never in charts. | Orange on white is 2.52:1 (fails for text); keeping it rare keeps it meaningful. | Active |
| D-22 | 2026-11-09 | **Product name confirmed: Mahamm · مهام**, retaining its separate name alongside Raedat's identity. | User confirmed the name during preparation; resolves Q-01 and Q-11. | Active |
| D-23 | 2026-11-09 | **App fonts confirmed: Tajawal for Arabic and Montserrat for English/digits.** Gotham remains part of the source brand guide; its web-license status is still unknown. | User confirmed Montserrat as the app's English font. This choice does not assert a Gotham license or depend on resolving Q-09. | Active |
| D-24 | 2026-11-09 | **Figma-first design preparation, delegated to Codex**, with a simple, uncluttered interface for staff with little technical experience. | User delegated the design approach. Prepare brand-based foundations and clear everyday flows in Figma before implementation; existing product scope and unresolved rules still apply. | Active |
| D-25 | 2026-11-09 | **Private GitHub repository created: [alhawajm/mahamm](https://github.com/alhawajm/mahamm).** | User confirmed no Mahamm infrastructure existed and authorized its creation. The connected personal account was the only available account; repository privacy and admin/push access were verified. | Active |
| D-26 | 2026-11-09 | **Continue the initial My Day/Capture design review in a local interactive preview after the Figma Starter MCP allowance is exhausted.** Preserve the Figma foundations and components; do not upgrade the plan automatically. | The user delegated the design workflow. The preview keeps preparation moving with the same brand tokens and both locales/themes; full Figma screen compositions and D-01/D-02 completion remain outstanding. | Active |
| D-27 | 2026-11-09 | **Empty Railway project created: [mahamm](https://railway.com/project/b5f55c1b-70d3-42b0-87f8-e1da4fda8c36)** in the existing Markos AI's Projects workspace. | User authorized infrastructure creation. Existing authenticated access had one workspace; no services, deployment, or billing settings were provisioned or changed. | Active |
| D-28 | 2026-11-09 | **P0-01 proves the scaffold, local Postgres startup, quality gates and bilingual smoke tests.** Database schema/migration/seed behavior remains P0-02 and scheduler behavior remains P0-08. | Resolves the cross-phase fresh-clone criterion without fake passing commands or expanding application behavior. CI gains real feature/integration journeys as their named tasks land. | Active |
| D-29 | 2026-11-09 | **Pin compatible supported tooling:** Node 24, Next 16.4.5, React 19.3.1, TypeScript 6.0.3, ESLint 10.14.0, Tailwind 4.3.5, pnpm 10.34.9. Three exact-version legacy plugin peer labels have narrow pnpm exceptions. | Current official support and actual lint/test/build verification take precedence over blindly selecting incompatible newest compiler/package-manager majors. See development notes for primary sources and rationale. | Active |
| D-30 | 2026-11-09 | **Local Mahamm Postgres uses loopback port 5433 by default**, configurable with `POSTGRES_PORT`. | Port 5432 is already occupied on the development machine. Preserve that existing service and keep Mahamm's local container isolated. | Active |
| D-31 | 2026-11-09 | **Reuse the existing checksummed Tajawal/Montserrat subset files through `next/font/local`.** Preserve font licenses, weights and Unicode ranges. | Keeps the approved typography and makes production builds independent of Google font downloads. This changes asset loading, not the confirmed visual identity; full P0-05 preference/font acceptance still applies. | Active |
| D-32 | 2026-11-09 | **Defer automated major version updates for `typescript` and `@types/node` until compatibility is reviewed against D-29.** Keep minor/patch updates and existing security-update settings; retain Dependabot's release-age protection without bypasses. | Grouping minor/patch updates did not exclude ungrouped majors, so the first updater attempted TypeScript 7 and Node types 26. Its actual failure was a three-day minimum-release-age block on already-pinned `@tailwindcss/postcss@4.3.5`, not failed application CI or a demonstrated infrastructure outage. | Active |
| D-33 | 2026-11-09 | **Use stable Prisma 7.10.1 with the PostgreSQL driver adapter and a generated ESM TypeScript client.** Keep generation independent of database credentials; apply committed migrations explicitly. | Fits Node 24/TypeScript 6; the registry's newest Prisma tag is a release candidate, not the selected stable baseline. `pg`, its types and `tsx` support the driver and seed CLI; `server-only` prevents importing the application DB wrapper into client bundles. | Active |
| D-34 | 2026-11-09 | **Activity reference IDs are immutable scalar audit identifiers without foreign keys.** Other live entities retain explicit relational constraints. | Append-only audit history must survive the documented creator hard-delete window without cascading removal or `SetNull` rewriting historical rows. Task visibility and permission checks remain mandatory in services; an audit ID does not grant access. | Active |
| D-35 | 2026-11-09 | **Keep seeds local/test-only, deterministic at 28 October 2026 10:00 Bahrain, and require a separate `_test` database for integration tests.** | The spec's nine named personas are placeholders, not a staff directory. Fixed IDs/timestamps, transactional upserts and append-only audit inserts make reruns identical; production guards prevent accidental fixture loading. Sample holidays are not an official calendar. The Sunday summary setting stores `{day:"SUNDAY",time:"12:00"}` to encode its documented default. | Active |
| D-36 | 2026-11-10 | **Continue development in `C:\Project\Mahamm`.** Keep the original Desktop checkout as a point-in-time copy. | The user requested copying the project into the open workspace. Git history and unfinished work were copied and verified by file hashes; all subsequent edits use the workspace. | Active |

## Open questions (current defaults in brackets)

| ID | Question | Owner | Default until answered |
|---|---|---|---|
| Q-01 | ~~Final product name?~~ Resolved by D-22 on 2026-11-09 (see Q-11). | Mohamed | Original default: "Mahamm" (مهام); confirmed as Mahamm · مهام. |
| Q-02 | ~~Brand colors/logo?~~ Answered: Raedat brand guide applied (D-19 to D-21). | – | – |
| Q-03 | Shared mailbox for app emails? | Mohamed / IT | Create `tasks@raedat.bh` |
| Q-04 | Official public holidays for 2026–2027? | Admin | Admin enters them before Phase 2 |
| Q-05 | Arabic display names for each team member? | Each person | Ask at onboarding (Settings › Profile) |
| Q-06 | Custom domain? | Mohamed | Suggest `tasks.raedat.bh`; Railway subdomain until set up |
| Q-07 | Named developer for day-to-day maintenance? | Mohamed | Required before Phase 1 rollout |
| Q-08 | Does the Chairman prefer requests to skip the inbox? (see D-07) | Mohamed to ask | Inbox with priority marker |
| Q-09 | Does Raedat own a Gotham **web** font license? License status remains unknown; app font choice confirmed separately in D-23. | Mohamed / brand designer | Original default: Montserrat until confirmed; user has now selected Montserrat for the app. |
| Q-10 | Master logo files (SVG/AI) from the brand designer? | Mohamed | SVGs extracted from the PDF guide in `design/brand/` |
| Q-11 | ~~Product name: keep a separate name ("Mahamm") next to the Raedat logo, or simply "Raedat Tasks · مهام رائدات"?~~ Resolved by D-22 on 2026-11-09. | Mohamed | Original default: "Mahamm" placeholder; confirmed as Mahamm · مهام. |

## Feedback log (pilot and rollouts)

| Date | From | Feedback | Action / decision |
|---|---|---|---|
| | | | |
