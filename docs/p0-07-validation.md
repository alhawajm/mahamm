# P0-07 · App shell and entry screens

This milestone adds the authenticated application frame, S01 Sign in, S02 Welcome and route foundations. It uses the existing Raedat tokens, local fonts, UI kit and approved SVG assets. Task lifecycle, capture/parser, search, notification delivery and installation remain their named milestones.

## Acceptance and behavior

| Requirement | Implementation and evidence |
| --- | --- |
| Responsive navigation | Below 640 px: My Day, Inbox, raised orange capture, Team, More. At 640–1023 px: 64 px icon rail. At 1024 px and above: 240 px sidebar, manually collapsible to 64 px. Active links, translated tooltips, keyboard More/account controls, skip link, bottom clearance and 44 px targets. |
| S01 | One Microsoft sign-in action, existing theme-aware wordmark, contour, Mahamm value text and language choice. Friendly translated access/error states. Fixed sign-in/sign-out destinations. Local fixture chooser appears only in explicitly enabled nonproduction test mode; no email/password form. |
| S02/J1 | Language, theme with real UI-kit task preview, then notification placeholder. Changes persist through existing self-preference APIs; pending/failed saves block advancement. Continue/Back preserve focus. Skip/Finish persist once and returning users bypass Welcome. No notification or installation prompt. |
| First-user defaults | Only newly created Microsoft accounts take validated device/browser choices; existing profiles are not rewritten. Backend tests cover both paths. |
| Access | Anonymous routes redirect to Sign in; incomplete users reach Welcome; completed users reach the shell. Overview requires manager/executive/admin; administration requires admin. Each page repeats the fresh guard. Role changes are reread from the database. |
| Privacy | Own pending Inbox count uses `visibleTasksWhere` and explicit owner/acceptance constraints. Only own active project pins and shared active project headings are read. Task/person detail foundations return generic 404 without resource queries. Rollback-only integration tests prove private foreign tasks are excluded, including for elevated actors. |
| Completion API | Same-origin, bounded JSON POST with strict empty object; active self-only preference policy; injected clock; idempotent timestamp. Forged target/role/time fields are rejected. Preferences and other users stay unchanged. UI rejects malformed success timestamps. |
| Placeholder honesty | Readonly capture can receive the specified focus/shortcut; phone capture, search and bell explain their forthcoming purpose. They do not create tasks, request permission, send notifications or fabricate badges. Offline notice says to reconnect to save; no durable queue is claimed. |
| Loading/errors | 150 ms delayed My Day skeleton, branded failure/Retry and forbidden/not-found views. Permission checks run before streaming loaders, verified by raw 403/404 assertions rather than visual text alone. |

The eight-combination J1 matrix covers English/Arabic, light/dark, 375 px/1440 px, live preferences, all Welcome steps, Finish/reload, keyboard and zero-violation axe scans. Additional cases cover Skip, cold guard paths, exact breakpoints, all four roles, role revocation with an existing cookie, strict completion HTTP behavior, malformed success/Retry and offline/reconnect. Fixture proof is separate from the previously verified real Microsoft registration.

## Local verification · 11 Nov 2026

- Lint, formatting, TypeScript, semantic-token and RTL guards, contrast checks and the credential-free production build pass.
- Unit/database suite: 732 tests across 22 files pass; statement coverage 99.75%, branch coverage 98%, functions and lines 100%.
- Production browser suite: 48 cases pass, including signed-out entry, device preferences, hydration, fonts and production exclusion of the test provider.
- Authentication suite: 37 cases pass, including 19 J1 cases and the existing preference/session coverage.
- Component gallery/preview regression suite: 56 cases pass. Together the three browser/API suites contain 141 cases.
- The complete browser gates run 100 axe scans across entry, shell and component states, with zero violations.
- CI exposed an accessibility audit racing the separately streamed translated document title after a preference refresh. J1 now waits for the exact expected title and settled Welcome state before auditing; every axe rule remains enabled, so a missing or incorrect title still fails explicitly.
- Eight My Day shell images were reviewed in `design/review/p0-07`. Welcome review captures remain ignored local artifacts. The Arabic desktop capture alignment was corrected and both Arabic desktop J1 cases rerun successfully; all four desktop J1 cases also pass after checking physical keyboard shortcuts with Arabic key values.

## File groups

- `src/components/shell/*`: navigation, account controls, connectivity notice and route placeholders.
- `src/components/entry/*`, `src/features/entry/*`, `src/app/(auth)/*`: branded entry and welcome UI.
- `src/app/(app)/*`: protected shell, My Day loading group, role/resource guards and route foundations.
- `src/server/{entry-context,services/onboarding,services/shell}.ts`, `api/me/onboarding`: request-scoped entry state and authorized reads/completion.
- `src/server/auth/{auth,identity,config}.ts`: creation-only device defaults and custom sign-in/error destinations; tenant/member/admin policy remains unchanged.
- Shared preference controls/provider: selectable field subsets and confirmed boolean save result; existing save/rollback/refresh behavior retained.
- `messages/{en,ar}.json`, public brand contour: translated copy and exact approved asset.
- Unit/integration and J1/production tests: entry, privacy, HTTP guards, rendering and state regressions.

No dependency or schema migration was added. Arabic strings are drafted for staff review before rollout. Figma D-01/D-02 remain outstanding in the design record; local implementation does not claim that work complete.
