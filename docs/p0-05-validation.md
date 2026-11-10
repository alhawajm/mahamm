# P0-05 · Language, fonts and theme validation

This foundation adds reusable language/appearance controls to the branded scaffold. Authenticated choices persist to the current active user's profile; anonymous choices stay in validated device cookies. Profile values are authoritative. System remains a stored preference and follows the device's effective appearance. Full Welcome, Settings and navigation composition remain later build-plan tasks.

| Acceptance criterion | Verification |
|---|---|
| Language switching and persistence | Pure precedence/validation tests, self-only service tests and rollback-only PostgreSQL tests cover both locales and all theme values. All 17 authenticated browser/API cases pass: UI saves, reload, fresh sign-in, stale-cookie precedence, untouched other-user preferences, failed-save rollback/Retry and focus restoration. |
| Theme before paint | A fixed head script resolves the validated preference; OS-change listeners retain System behavior. Production checks block application JavaScript and sample painted backgrounds before hydration for System/Light/Dark. Explicit choices and live OS changes pass at both viewport sizes. |
| Correct mixed-script fonts | Six licensed, checksummed local subsets retain canonical upstream Unicode ranges. Chromium's actual rendered-font API confirms Tajawal Arabic and Montserrat Latin/Western digits for both locales at both viewport sizes; fonts load locally. |
| Direction and brand assets | The audited DirectionalIcon API excludes nondirectional marks. Theme-specific wordmarks have fixed geometry; icons are rendered from the supplied SVG with maskable safe-zone padding. Thirty-one asset/font/icon tests pass. |
| Layout stability | Lighthouse 13.6.0 mobile audits report CLS **0** and accessibility **100** for English/light and Arabic/dark. Performance scores are 94/95; the priority hint on the brand image passes. [Sanitized audit metrics](p0-05-audits.json) preserve the viewport, simulation and measured values. |

All **640 unit/integration tests** pass across 16 files, with 99.73% statement, 97.87% branch and 100% function/line coverage in the configured modules. All **36 production browser checks** pass, including 20 axe scans with zero violations across the old/new locale/theme matrix. All **17 isolated auth/browser checks** pass. Lint, formatting, types, design/RTL gates and the production build pass; the final build also succeeds with Microsoft/auth/database credentials cleared.

Eight visual combinations were captured and individually inspected: English/Arabic, light/dark, phone 375×844 and desktop 1440×1000. Text, control order, 44px targets, keyboard focus, wordmarks, clipping and overflow checks pass. Working screenshots and complete Lighthouse reports remain ignored under `design/.local/`.

A regression test proves fresh server preferences can restore earlier values after another device changes them during refresh. The old value-only snapshot comparison fails with the control stuck on Arabic while the database is English; tracking each new authoritative snapshot passes. Controls stay busy until server refresh completes and restore focus after their enabled DOM commit.

The mobile Lighthouse runs cover the local production-build scaffold at 375×844/DPR 1 with default simulated throttling. Measured LCP is about 2.9 seconds in these runs. The complete My Day timing budget is assessed with its implemented data/view.

The API accepts only a strict nonempty locale/theme patch, caps JSON body size, rejects cross-origin writes and derives the target from the server actor. The service checks the self-only capability, requires an atomically active stored user and updates only supplied fields plus the injected timestamp. Cookies never authorize access, and failed updates do not set them.

Test servers use isolated configuration: production anonymous checks clear Microsoft/admin/database settings and do not reuse the user's development server; authenticated browser checks use the existing dedicated `_test` database and disable real Microsoft sign-in. Fixture mutations restore prior values. Real local company sign-in remains the separate P0-04 evidence.

The larger change is divided into focused review commits for persistence, API boundaries, brand assets/fonts, presentation/controls, test isolation, browser regressions and documentation. No new application dependency, migration, task query, task activity, or Microsoft permission is required. Lighthouse was run as a pinned temporary CLI. Local font/icon provenance stays checked in; private runtime reports stay under ignored `design/.local/`.

During local verification the older time-zone subprocess probes hit their unchanged 15-second limit under suite startup load. Importing the three public date-fns function subpaths instead of the full index reduced the identical isolated three-zone run from 28.32 seconds to 4.36 seconds. Fixture-owning files run sequentially against the shared test database, and connection startup occurs in explicit setup hooks before the identity/preference rule-test timers. Calendar logic, assertions and rule-test timeouts remain unchanged.
