# P0-06 validation

This is the original P0-06 implementation record. The reusable UI kit covers design-system §5 families 1–16. Current owner review uses the [simple My Day preview](phase-0-review.md); developers opt into full component states through `/dev/components?allStates=1`. Development review routes return 404 in production. The original [interactive design artifact](../design/preview/README.md) remains available separately.

The Figma library is still incomplete. A fresh metadata read worked, but library access and read-only Plugin API execution returned the Starter tool limit. D-43 records the local review path under the user's delegated design workflow; no upgrade or claim of Figma completion is made.

## Acceptance evidence

Local gates passed: lint, formatting, typecheck, all **648 unit/database tests**, credential-free production build, **44 production browser checks**, **17 authenticated browser/API checks**, and the **56-case gallery matrix** (the calendar group was rerun after narrowing its selector to the new enabled/disabled examples). Coverage remains 99.73% statements, 97.87% branches and 100% functions/lines. The gallery adds 40 zero-violation axe scans; the existing production suite retains its 20 zero-violation scans. Eight My Day images were captured and visually reviewed.

The final authenticated run passed after clearing a stale generated `.next/dev` cache that had caused repeated HMR reloads. No production output, database contents, credentials or access rules were cleared. Temporary diagnostic hooks were removed before the final run.

| Criterion | Implementation and verification |
| --- | --- |
| All 16 component families | Actions/fields, selection/chips, status/avatars, task rows, cards/section headers, responsive sheets, side panels, queued toast/Undo, date picker, empty states, skeletons, stat tile and segmented progress. The gallery shows default, error, disabled and loading examples where meaningful; hover, focus and pressed states are interactive. |
| Both languages, themes and sizes | Gallery browser cases cover English/Arabic, light/dark, 375×844 and 1440×1000. Native local fonts and semantic tokens are shared with production. |
| Keyboard and touch | Select/combobox/radio keyboard behavior, status context menu, focus traps/restoration, actual phone touch swipes, mirrored RTL actions, sheet handle dismissal and date arrow navigation are exercised in Chromium. All interactive targets retain at least 44px hit areas. |
| Accessibility | Full gallery, capture dialog, combobox popup, calendar popup and My Day axe scans require zero violations. Status always has an icon and label; progress has numeric text and a legend. |
| Date behavior | Eight focused unit cases prove injected-clock choices, Thursday/Friday/Sunday boundaries, holidays and invalid inputs. Calendar uses Sunday first, Gregorian dates, Western digits and Bahrain timezone. Weekend/holiday markers warn without blocking selection. |
| Preview isolation | Synthetic fixtures stay in component state. Tests reject API writes; preview choices do not update staff profiles or cookies. Both preview routes must return HTTP 404 in the production server. |
| Visual snapshot | Eight My Day snapshots are committed under `design/review/p0-06`, following AGENTS' permitted screen list. These are reviewed local Chromium artifacts, not cross-platform pixel comparison baselines. |

## File groups

The existing preference selects also gain an initial hydration guard. A deterministic browser test holds Next scripts, proves both server-rendered controls disabled, then releases hydration and verifies the first language choice and focus. It failed before the guard and passed after it; this addresses an observed cold authenticated check that selected a language before a PATCH handler was ready. Saving, rollback and refresh behavior are unchanged.

- `src/components/ui/controls*`: shadcn-style Radix/cmdk controls and token styling.
- `src/components/ui/content*`: status, avatars, task rows, cards, empty/loading/stat/progress components.
- `src/components/ui/date-picker*`, `calendar-dates.ts`: accessible calendar and injected-date shortcuts.
- `src/components/ui/overlays*`: responsive dialog/sheet, side panel and one-visible-toast queue.
- `src/app/dev/*`, `messages/{en,ar}.json`: development gallery, My Day composition and translated labels.
- `src/components/preferences-controls.tsx`, `tests/e2e/preference-hydration.spec.ts`: safe initial interaction while JavaScript loads.
- `tests/gallery/*`, `tests/unit/calendar-dates.test.ts`, `tests/e2e/dev-routes.spec.ts`: interactive, date-boundary and production-isolation checks.
- `playwright.gallery.config.ts`, package scripts and CI: anonymous development checks after production/auth verification.

The diff is separated into focused review commits because the complete 16-family kit exceeds the build plan's approximate 600-line review guideline. The generated dependency lockfile is a separate commit.

## Dependency choices

Pinned `radix-ui@1.8.1`, `cmdk@1.1.1` and `@daypicker/react@10.0.2` supply the declared shadcn/Radix interaction patterns, searchable combobox and keyboard calendar. No second component framework is added. Typed CSS-module variants make extra class/variant helper packages unnecessary. Sheet drag dismissal adds a handle-only pointer gesture around Radix Dialog; no unmaintained drawer dependency is introduced.

Primary sources reviewed: [Radix releases and public subpaths](https://www.radix-ui.com/primitives/docs/overview/releases), [shadcn Command registry](https://ui.shadcn.com/r/styles/radix-vega/command.json), [DayPicker v10 migration](https://daypicker.dev/upgrading). All selected releases predate this task by more than three days; no release-age bypass was added.

## Limits and remaining work

This is component presentation with controlled examples. It does not implement task lifecycle services, the real capture parser, durable offline changes, notification delivery or the full application shell. Those remain their named build-plan tasks. The staff-facing preview deliberately omits component terminology from its task canvas; review controls remain in the outer toolbar. D-01/D-02 Figma work remains outstanding. New Arabic strings are complete; staff terminology feedback can be collected during product review.
