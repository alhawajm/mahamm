# 04 · Design System

The look and feel of Mahamm. Designers build the Figma library from this file; Codex implements it in code from `design/tokens.css`. If Figma and this file disagree, raise it in `08-decisions-log.md`; don't silently pick one.

**Built on the Raedat (رائدات) visual identity.** Brand colors purple `#5818D3`, orange `#F6861F`, black `#0F0F0F`; Arabic font Tajawal; English font Gotham. Brand files are in `design/brand/`.

**Personality in three words: confident, warm, clear.**
Raedat's purple carries every important action; orange is the spark used for a few brand moments; everything else is calm paper-white (or near-black) so the work stays in front. Nothing shouts. Everything is where you expect it.

---

## 1. Design principles

These came out of the research (sources at the end). Each is a question you can hold a screen up against.

1. **One thing leads.** Where does the eye go first? Each screen has exactly one primary action and one most-important piece of information. Everything else supports it.
2. **Quiet at rest, present on intent.** Secondary actions appear on hover/focus (desktop) or in a "more" menu (phone). Borders and separators are soft; nothing competes for attention it hasn't earned.
3. **Glanceable in 5 seconds.** On dashboards and My Day, someone should know where they are and what to do next within five seconds. If not, cut or group.
4. **Recognition over recall.** States are always visible (status icons, labels, chips). Users never have to remember what a color or icon means.
5. **Color means something.** Color is reserved for status, signals and the single brand action. Never decorative. Never the only carrier of meaning (always icon + label too).
6. **Instant feedback.** Every action responds within 100 ms. Saves are optimistic; failures roll back with a clear message and Retry.
7. **Every empty state is a next step.** A blank area is a bug.
8. **Mirror correctly.** Right-to-left is not a flipped picture: layout and directional icons mirror; numbers, clocks, media controls, checkmarks and logos do not.
9. **Stable geometry creates calm.** Consistent margins, aligned columns, predictable placement of actions across screens. Things don't jump.
10. **Phone for capture, desktop for overview.** Design capture, inbox and My Day phone-first; review, project boards and the overview desktop-first. Both must fully work on both.

---

## 2. Color

All values live in `design/tokens.css`. Every text pair is verified against WCAG 2.2 AA (4.5:1 for text, 3:1 for UI parts like input borders and focus rings) by `tools/check-contrast.mjs`, which runs in CI.

### 2.1 Palette at a glance

| Role | Token | Light | Dark | Use |
|---|---|---|---|---|
| Page background | `--color-bg` | `#F6F5F8` paper white, hint of violet | `#0F0F0F` brand black | App canvas |
| Surface | `--color-surface` | `#FFFFFF` | `#18171B` | Cards, panels, sheets |
| Subtle fill | `--color-surface-2` | `#EFEEF3` | `#211F26` | Inputs, hover rows, stripes |
| Hairline | `--color-border` | `#E3E1EA` | `#2D2B33` | Card edges, dividers (decorative) |
| Strong border | `--color-border-strong` | `#85818F` | `#6E6A78` | Inputs, checkboxes (meets 3:1) |
| Text | `--color-text` | `#0F0F0F` brand black | `#EEEDF2` | Primary ink |
| Muted text | `--color-text-muted` | `#524E5C` | `#ABA7B6` | Labels, secondary |
| Subtle text | `--color-text-subtle` | `#696574` | `#9691A2` | Timestamps, placeholders |
| **Primary (Raedat purple)** | `--color-primary` | `#5818D3` | `#A68BF7` | Primary button, links, focus, In Progress |
| Primary soft | `--color-primary-soft` | `#EEE8FC` | `#251A47` | Selected row, primary chip bg |
| **Accent fill (Raedat orange)** | `--color-accent-fill` | `#F6861F` | `#F6861F` | Brand moments only (see 2.2); content on it uses `--color-on-accent` `#0F0F0F` |
| Accent text | `--color-accent` | `#A64B00` | `#F7A35A` | Orange-family text (event labels, countdowns) |
| Success | `--color-success` | `#1E7B45` | `#5CC88A` | Done, positive deltas |
| Warning | `--color-warning` | `#8A6200` | `#E9C25B` | Rolled over, due soon (gold, deliberately not brand orange) |
| Danger | `--color-danger` | `#C42B1C` | `#F2877B` | Overdue, blocked, destructive |

Each signal and status color has a `-soft` partner for backgrounds (chips, banners). Text on a soft background uses the strong color of the same family.

### 2.2 How the brand colors are used
- **Purple (`#5818D3`) is the working color.** It carries the one primary action per screen, links, focus rings, selection and "In Progress". White on purple measures 8.45:1, so it is fully accessible as a button color. In dark mode it lightens to `#A68BF7` (pure brand purple is too dark to read on near-black: 2.27:1).
- **Orange (`#F6861F`) is the spark, used sparingly.** Orange on white is only 2.52:1, so it **never** carries text on light surfaces. It appears as a fill with black content (7.62:1) in exactly these places:
  1. The phone **capture "+" button** (the brand chevron's color; the action people repeat most)
  2. **Event** markers and countdowns (`sparkles` icon, event chip)
  3. **Celebration** moments (the Done check animation flash, "All done for today", inbox zero)
  4. Brand surfaces: sign-in, onboarding, emails, empty-state illustrations
  If more than two orange elements are visible on a working screen, one of them is wrong.
- **Black (`#0F0F0F`) is the ink** in light mode and the canvas in dark mode, matching the brand's black logo variation.
- **Warning is gold, not orange.** "Rolled over" and "due soon" use gold `#8A6200` so they are never confused with brand orange (and always carry an icon + label).
- **Neutrals carry a faint violet tint** so grays feel related to the purple instead of cold.
- **Dark mode is designed, not inverted.** Canvas is the brand black `#0F0F0F` (not pure `#000`), surfaces step up in lightness, text is off-white, and colors are lighter and softer so they don't vibrate. Depth comes from lighter surfaces and borders, not shadows.

### 2.3 Task status colors (always with icon + label)

| Status | Icon (Lucide) | Color token | Notes |
|---|---|---|---|
| To Do | `circle` (outline) | `--color-status-todo` | Neutral; most tasks look calm |
| In Progress | `circle-dot` / half-filled circle | `--color-status-progress` (purple) | |
| In Review | `eye` | `--color-status-review` (blue) | |
| Done | `circle-check` | `--color-status-done` (green) | Title gets muted, not struck through (strike-through hurts Arabic legibility) |
| Dropped | `circle-x` | `--color-status-dropped` | Muted, title struck through only in Latin |
| **Blocked** (flag) | `octagon-pause` | `--color-danger` | Label "Blocked" always shown |
| **Overdue** (derived) | `clock-alert` | `--color-danger` | Text: "2d late" / «متأخرة يومين» |
| **Rolled over** (derived) | `refresh-cw` + count | `--color-warning` (gold) | "↻ 3" badge |
| **Event** | `sparkles` | `--color-accent-fill` icon chip with `--color-on-accent`, or `--color-accent` text | Event projects and countdowns |
| Priority High | `chevron-up` | `--color-warning` | Icon only + tooltip/aria-label |
| Priority Urgent | `chevrons-up` | `--color-danger` | Icon only + tooltip/aria-label |

### 2.4 Charts (dashboards)

Chart colors are separate tokens because chart marks need more saturation than UI text colors. They were validated for color-vision deficiency (protanopia/deuteranopia) separation and 3:1 contrast on the surface in both themes.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--chart-series-1` | `#5818D3` | `#8B6CF2` | Default: every single-series chart (completed per week, workload) |
| `--chart-done` | `#1F9D55` | `#2DAF66` | Progress bar segment: Done (first) |
| `--chart-progress` | `#5818D3` | `#8B6CF2` | Progress bar segment: In Progress (second) |
| `--chart-review` | `#1C7ED6` | `#2A9BD3` | Progress bar segment: In Review (third) |
| `--chart-track` | `#E3E1EA` | `#2D2B33` | Empty remainder of a progress bar (= To Do) |
| `--chart-grid` / `--chart-axis` | hairline / `#85818F` | hairline / `#6E6A78` | Recessive grid and axis |

The three segment colors pass color-vision checks for every pair, so their order can change without risk; the default order is Done · In Progress · In Review · track. Orange is never a chart color (it would read as a warning and compete with the brand moments).

Chart rules:
- **Most charts are one series, one color.** Bars for people or projects all use `--chart-series-1`; the bar length carries the value. Never color bars by their value.
- **Never more than 3 series in one chart.** Need more? Use small multiples or a table.
- **Never two y-axes.** Two measures → two charts.
- **Thin marks.** Bars with 4 px rounded ends at the data end, 2 px gap between adjacent bars; lines 2 px; markers ≥ 8 px.
- **Text on charts uses text tokens**, never the series color.
- **Direct labels, selectively**: label the latest value and notable points, not every bar.
- **Hover/tap tooltips** on every chart; tap targets larger than the mark.
- **"View as table"** toggle on every chart (accessibility + precision).
- **Soft-limit lines** (e.g. workload) are dashed `--chart-axis` with a label.
- Simple bar and line charts only. No pies, donuts, gauges, 3D, or radar charts.

---

## 3. Typography

**Arabic: Tajawal** (brand font; free on Google Fonts). **English: Gotham** (brand font; commercial license from Hoefler&Co/Monotype required for web use). Until a Gotham **web** license is confirmed, use **Montserrat** (free, Google Fonts), the closest open alternative to Gotham. Switching later is a one-line change in `--font-sans`.

- **One font stack for both languages:** `"Tajawal", "Gotham", "Montserrat", system-ui…`. Load Tajawal with the **arabic subset only** and Montserrat/Gotham with the **latin subset only**, so Arabic letters always render in Tajawal and Latin letters and digits always render in Montserrat/Gotham, even inside the same sentence. (`next/font/google` emits `unicode-range` per subset, which makes this automatic.)
- **Weights to load:** Tajawal 400, 500, 700 (Tajawal has no 600). Montserrat 400, 500, 600. The token `--weight-strong` is 600 in English and 700 in Arabic.
- `display: swap`. Monospace (rare): system mono stack.

| Token | Size | Line height | Weight | Use |
|---|---|---|---|---|
| `--text-3xl` | 44 px | 1.1 | strong | Review-mode headline numbers |
| `--text-2xl` | 32 px | 1.15 | strong | Stat tile numbers |
| `--text-xl` | 24 px | 1.3 | strong | Page titles (desktop) |
| `--text-lg` | 20 px | 1.3 | strong | Page titles (phone), sheet titles |
| `--text-md` | 17 px | 1.4 | strong | Section headings ("Overdue", "Today") |
| `--text-base` | 15 px | 1.55 Latin / 1.7 Arabic | 400 | Body, task titles (500 for task titles) |
| `--text-sm` | 13 px | 1.5 | 400/500 | Chips, secondary text, labels |
| `--text-xs` | 12 px | 1.4 | 500 | Badges, timestamps, meta |

Rules:
- **Arabic gets more line height** (`--leading-arabic` 1.7). Weight 700 only for headings and big numbers; body text 400/500. No italics in Arabic (emphasis = weight or color).
- **Montserrat runs wide**: body stays at 15 px with normal letter-spacing; never track it out or set long English labels in all caps.
- **Phone inputs are at least 16 px** to stop iOS zooming on focus.
- **Numbers:** Western digits (0–9) in both languages by default (decision D-05). Use `font-variant-numeric: tabular-nums` in tables, axes, counters that change; proportional figures for big standalone numbers.
- **Sentence case** everywhere in English. No ALL CAPS except 2–3 letter abbreviations.
- **Mixed-direction text:** user content uses `dir="auto"`; UI chrome follows the page direction. Names, project names and URLs in the other script render correctly via the Unicode bidi algorithm; wrap them in `<bdi>` when inserted into sentences ("Sara accepted <bdi>Gala 2026</bdi>").

---

## 4. Space, layout, shape

- **4 px grid.** Use `--space-*` tokens only. Common rhythm: 8 inside components, 16 between related items, 24 between groups, 32+ between sections.
- **Reading width:** lists max 960 px wide on desktop, centered in their column. Wide screens get more whitespace, not wider rows.
- **Task row:** 44 px min height on desktop, 56 px on phone (2-line title allowed, then truncate with tooltip/full view).
- **Radius:** 6 chips · 8 inputs/buttons · 12 cards/panels · 16 sheets/modals · full for pills/avatars.
- **Elevation (light):** cards use a hairline border, *no* shadow at rest; `--shadow-2` for popovers/menus; `--shadow-3` for sheets/modals. **Dark:** borders + lighter surface; shadows only for overlays.
- **Breakpoints:** phone < 640 · tablet 640–1023 · desktop ≥ 1024 · wide ≥ 1280.
- **Icons:** Lucide, 16 px in dense UI, 20 px in navigation and buttons, 1.75 stroke. Icon-only buttons always have `aria-label` and a tooltip.

---

## 5. Components (build in this order)

Built on **shadcn/ui** (Radix primitives, accessible by default) restyled with our tokens. Each component ships with: all states (default, hover, focus-visible, active, disabled, loading), light + dark, LTR + RTL, and a developer-only state gallery at `/dev/components?allStates=1` (dev only). Owner reviews use the focused `/dev/preview`; the default `/dev/components` link opens that preview.

1. **Button**: primary (purple fill), secondary (surface + strong border), ghost, danger. Sizes sm 32 / md 36 / lg 44 (phone default 44). Loading state keeps width.
2. **Input / Textarea / Select / Combobox**: 1 px `--color-border-strong`; focus ring 2 px purple with 2 px offset; error state with `--color-danger` border + message below (not just color).
3. **Checkbox / Toggle / Radio**: Toggle for settings, Checkbox for checklists.
4. **Chip** (token chips in capture; filter chips): removable variant with × (× never mirrors).
5. **Status pill + status icon button** (cycle on tap, full menu on long-press/right-click).
6. **Avatar** (Microsoft photo; fallback initials on a neutral soft fill, never random colors) + avatar group (max 3 + "+2").
7. **Task row** (the most-used component: get this perfect; see §6).
8. **Card / Section header** (title, count, optional action, collapse chevron that mirrors in RTL).
9. **Sheet** (phone bottom sheet with drag handle; desktop: centered dialog ≤ 560 px).
10. **Side panel** (task detail on desktop).
11. **Toast** (bottom-center phone, bottom-end desktop; 5 s; Undo action; max 1 visible + queue).
12. **Date picker**: quick picks first (Today, Tomorrow, Thursday, Next week, Pick date…), Sunday-first week, working days highlighted, holidays marked.
13. **Empty state** (small line illustration + sentence + one button).
14. **Skeleton** (rows, tiles, chart blocks).
15. **Stat tile** (label, big number, delta with ▲/▼ + text, tappable).
16. **Progress bar** (segmented: Done / In Review / In Progress on track; label "12 of 20 done").
17. **Bar chart / line chart** wrappers (Recharts) applying §2.4 automatically, with table toggle.
18. **Command palette** (`Ctrl/⌘ K`).
19. **Navigation**: sidebar (Raedat wordmark at the top), bottom nav with the raised **orange capture button** (`--color-accent-fill`, black `plus` icon, 56 px circle), top bar.
20. **Brand header** for sign-in, onboarding and emails (logo + contour style element).

---

## 6. The task row (spec)

The task row is seen hundreds of times a day. It must be fast to scan and calm.

```
[status icon]  Title of the task that can wrap to two lines on phone   [avatar]
               📁 Gala 2026 · Thu · ↻2 · ⛔ Blocked · ☑ 3/7      [⋯ on hover]
```

- Start side: status icon button (24 px hit area 44 px).
- Title: `--text-base` weight 500; Done = `--color-text-muted`.
- Meta line: `--text-sm` muted; items separated by a middle dot; only present items are shown (no "No project", no empty placeholders).
- Due chip: "Today" (primary text), "Tomorrow", weekday name within 6 days, date beyond; overdue "2d late" in danger with icon.
- End side: owner avatar only when the owner isn't me; hover actions (desktop) Start/Done/More; phone: swipe toward end = Done, swipe toward start = Schedule (directions mirror in RTL).
- Selected/open: `--color-primary-soft` background + 2 px start-side purple bar.
- In-progress task in "Today": subtle purple soft background and "Working on" label.

---

## 7. Right-to-left rules

The app renders `<html lang="ar" dir="rtl">` for Arabic and `<html lang="en" dir="ltr">` for English.

**Always**
- Use CSS **logical properties** only: `margin-inline-start`, `padding-inline-end`, `inset-inline-start`, `text-align: start`, `border-start-start-radius`… In Tailwind: `ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `rounded-s-*`, `rounded-e-*`. Physical classes (`ml-`, `mr-`, `pl-`, `pr-`, `left-`, `right-`, `text-left`, `text-right`, `rounded-l-`, `rounded-r-`) are **banned by lint**.
- Never use `flex-row-reverse` to handle direction; let `dir` do it.
- Lists, navigation, breadcrumbs, board columns (To Do → Done), progress bars, sliders and carousels **flow from the start side**.

**Mirror** (apply `rtl:-scale-x-100` / a `.icon-directional` class)
- Back/forward arrows, chevrons for navigation and collapse, "send", "reply", "undo/redo" curved arrows, list-indent icons, swipe directions.

**Do not mirror**
- Numbers, dates, times, clocks, checkmarks, ×, search magnifier, media controls, logos, avatars, Microsoft brand button.

**Charts:** the time axis follows reading direction (in Arabic, the oldest week is on the right and the newest on the left; decision D-06). The value axis sits on the start side. Numbers inside labels are never reversed.

**Text**
- User content: `dir="auto"` per field and per rendered paragraph.
- Inputs for email/URL: `dir="ltr"` but aligned `text-align: start` to sit right in RTL.
- Arabic words are often shorter but taller: test both languages for truncation and line wraps on every screen.

**Testing:** every Playwright journey runs in both `ar` and `en`; visual snapshots of key screens in both directions and both themes (8 snapshots per key screen).

---

## 8. Motion

- Purposeful and quick: `--duration-fast` 120 ms for hover/press/toggle; `--duration-base` 180 ms for panels and chips; `--duration-slow` 260 ms for sheets.
- Easing `--ease-out` for entering, `--ease-in-out` for moving.
- **Moments of delight (small, never blocking):** completing a task draws the check in 200 ms with a brief orange flash behind it, and the row softly settles into "Done today"; finishing the Sunday review shows a brief "Week reviewed ✓"; inbox zero shows a calm illustration. No confetti.
- Respect `prefers-reduced-motion`: all motion becomes instant fades or none.
- Sheets on phone follow the finger and can be dismissed by dragging down.

---

## 9. Accessibility (WCAG 2.2 AA minimum)

- Contrast: enforced by `tools/check-contrast.mjs` in CI.
- Focus: always visible (`:focus-visible` 2 px purple ring, 2 px offset), logical tab order, focus trapped in sheets/dialogs and restored on close.
- Every interactive element reachable and operable by keyboard; skip-to-content link.
- Touch targets ≥ 44 × 44 px.
- Never color alone: status = icon + label; charts have labels/legend + table view.
- Screen readers: landmarks, `aria-live="polite"` for toasts, labels on icon buttons, chart summaries as text ("Completed per week: rising from 18 to 26 over 12 weeks").
- Text resizes to 200% without loss of content.
- Automated checks: `@axe-core/playwright` runs on every key screen in CI; zero serious/critical violations allowed.

---

## 10. Dashboard design rules (Overview, My stats, Review)

- **Top-left (start) is the most important thing.** Then scan in reading order. In RTL that's top-right.
- **Stat tiles first** (max 4), then the "Needs attention" list, then charts. Numbers people act on beat charts people admire.
- **Every number has context**: a comparison (vs 4-week average), a direction (▲/▼ with words, not just color), or a target.
- **Plain language over jargon**: "Done this week", not "Throughput"; "Late", not "SLA breach".
- **Ask of every element:** does this need to be here? Is this the clearest way? Could it merge with something else?
- **Progressive disclosure:** the overview answers "are we OK?"; tapping a tile answers "what exactly?".
- **No real-time ticking numbers.** Data refreshes on load and every 5 minutes; a quiet "Updated 09:42" timestamp.

---

## 11. Writing for both languages

- Write the Arabic and English strings as equals. Arabic in Modern Standard Arabic with a friendly, simple register; avoid stiff formal phrasing.
- Plurals: use ICU message format (`next-intl` supports it). Arabic has six plural forms; let the library handle them ("{count, plural, zero {…} one {…} two {…} few {…} many {…} other {…}}").
- Relative dates are localized via `Intl.RelativeTimeFormat` and `Intl.DateTimeFormat` with `numberingSystem: "latn"`.
- Never concatenate translated fragments; one full message per sentence with placeholders.

---

## 12. Brand elements (Raedat)

Files in `design/brand/` (vector SVGs extracted from the brand guide; replace with master files from the brand designer when available):

| File | What | Where it's used |
|---|---|---|
| `raedat-logo-lockup.svg` | Bilingual wordmark + chevron | Sign-in page, email header (light) |
| `raedat-wordmark.svg` | Bilingual wordmark, purple | Sidebar top (light theme), onboarding |
| `raedat-wordmark-white.svg` | Wordmark, white with orange dot | Sidebar top (dark theme), purple surfaces |
| `raedat-app-icon.svg` | Purple circle + orange chevron (brand favicon) | Favicon, PWA icons (192/512/maskable), apple-touch icon |
| `raedat-chevron.svg` | Orange chevron | Loading mark, splash, small brand accents |
| `raedat-contour-orange.svg`, `raedat-contour-purple.svg` | Contour-line style elements | Sign-in background, onboarding, empty states, email header, Review "week complete" screen |

Rules:
- **Logos never mirror** in RTL and are never recolored beyond the variations in the brand guide (purple, white-on-purple, white-on-black).
- **The chevron is a brand mark, not an icon.** Never use it as a "next" or navigation arrow (it would point the wrong way in Arabic). Navigation uses Lucide chevrons through `DirectionalIcon`.
- **Contour elements are for brand surfaces only** (sign-in, onboarding, empty states, emails, celebrations), at low emphasis: a single element, partly cropped off the edge, max ~30% of the area, never behind text or lists on working screens. In dark mode use them at reduced opacity on `--color-bg`.
- **The texture image** from the brand guide is for print/marketing; don't use it in the app UI (it adds weight and noise to a screen used all day).
- **App name in the UI:** the sidebar shows the Raedat wordmark with the product name beside it in text (see `08-decisions-log.md` Q-01).

---

## Sources (research behind this file)

- Linear, "Behind the latest design refresh" (2026) and "How we redesigned the Linear UI": linear.app/now
- Nielsen Norman Group on dashboard charts and journey mapping process: nngroup.com
- UX Studio, "Creating (actually) useful dashboards": uxstudioteam.com/ux-blog/dashboard-design
- UXmatters, "The hidden geometry of calm screens" (2026)
- Material Design bidirectionality guidelines; Adobe Spectrum bi-directionality; Mozilla RTL guidelines; SimpleLocalize RTL design guide (2026)
- Dark mode practice: Material Design dark theme guidance (dark gray surfaces, desaturated colors), Uxcel, Atmos
- WCAG 2.2 SC 1.4.3, 1.4.11, 2.4.11 (MDN and W3C summaries)
- Empty states and onboarding: UXPin, Smashing Magazine
- Raedat Mini Visual Identity Style Guide (brand colors, fonts, logo variations, style elements)
- Optimistic UI and perceived performance: Simon Hearne, OpenReplay
