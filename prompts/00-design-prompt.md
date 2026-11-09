# Design prompt (for an AI design tool)

Use this as the starting prompt in an AI design tool (Figma Make, or any UI generator). It is self-contained on purpose; the tool won't see the other docs. Generate **one screen per run** (paste the "Shared brief" + one "Screen" block), then refine by hand in Figma using the D-01 library. Expect to iterate: ask for changes in small steps ("reduce visual weight of the meta line", "make the primary action the only purple element").

---

## Shared brief (paste every time)

```
Design a screen for "Mahamm" (مهام), the internal task management web app of Raedat (رائدات, raedat.bh), a 10-person company in Bahrain. It is used on phones (capture, inbox, today's tasks) and desktops (reviews, dashboards). Every screen must exist in English (left-to-right) AND Arabic (right-to-left, fully mirrored), in light AND dark mode. It must look unmistakably like Raedat's brand.

BRAND: Raedat's identity is purple #5818D3, orange #F6861F and black #0F0F0F, with a bilingual wordmark (رائدات / raedat) and an orange chevron mark; brand style elements are flowing contour lines (like topographic rings) in purple or orange.

PERSONALITY: confident, warm, clear. Calm working screens: generous whitespace, soft hairline borders, no drop shadows on cards at rest, color only where it carries meaning. Think Linear's restraint and Things 3's friendliness, wearing Raedat's colors.

ONE THING LEADS: each screen has exactly one primary action (the only purple-filled button) and one most-important piece of information. Secondary actions are outline or ghost.

ORANGE IS THE SPARK, USED RARELY: only for (1) the phone's raised center capture "+" button (orange circle, black plus icon), (2) event markers/countdowns, (3) celebration moments, (4) brand surfaces like sign-in and empty states. Orange never carries text on white; content on orange is black. Never more than two orange elements on a working screen.

COLOR (use exactly these):
Light: page #F6F5F8, surface/cards #FFFFFF, subtle fill #EFEEF3, hairline #E3E1EA, input border #85818F, text #0F0F0F, muted text #524E5C, subtle text #696574, primary purple #5818D3 (text on it #FFFFFF), primary soft #EEE8FC with text #4610AE, orange fill #F6861F (content #0F0F0F), orange-family text #A64B00 on #FEF0E2, success #1E7B45 on #E5F3EA, warning gold #8A6200 on #FDF4D3, danger #C42B1C on #FDECEA, review blue #1460B8 on #E6F0FC.
Dark: page #0F0F0F, surface #18171B, subtle fill #211F26, hairline #2D2B33, input border #6E6A78, text #EEEDF2, muted #ABA7B6, subtle #9691A2, primary #A68BF7 (text on it #150A33), primary soft #251A47 with text #C8B8FA, orange fill #F6861F (content #0F0F0F), orange text #F7A35A, success #5CC88A on #15301F, warning #E9C25B on #36290A, danger #F2877B on #3D1A16, review #7DBDF0 on #142A40. Never pure #000 or pure #FFF backgrounds in dark mode; depth comes from lighter surfaces and borders, not shadows.

TASK STATUS (always icon + label, never color alone): To Do = outline circle, neutral; In Progress = half-filled circle, purple; In Review = eye icon, blue; Done = check circle, green (title becomes muted, no strikethrough); Blocked = octagon-pause icon + "Blocked" label, red; Overdue = "2d late" in red with clock icon; Rolled over = "↻ 2" gold badge; Event = sparkles icon on a small orange chip.

TYPE: Arabic in Tajawal; English and all digits in Gotham (use Montserrat if Gotham is unavailable). Sizes: 32 stat numbers, 24 page title desktop, 20 page title phone, 17 section heading, 15 body/task titles (titles medium 500), 13 chips/labels, 12 meta. Headings 600 in English, 700 in Arabic. Arabic line-height 1.7, no italics. Western digits (0-9) in both languages. Sentence case.

SHAPE & SPACE: 4px grid. Radius 6 chips, 8 buttons/inputs, 12 cards, 16 sheets. Task rows 44px min (desktop), 56px (phone). Touch targets ≥44px. Icons: Lucide, 1.75 stroke, 16-20px.

LAYOUT: Desktop ≥1024px: sidebar on the start side (240px) with the Raedat wordmark at the top (white version in dark mode), then My Day, Inbox with badge, Team, Projects, Review, Overview; Settings + avatar at bottom. Top bar with an always-visible one-line capture field ("Add a task… try: Prepare report @Ali Thursday") and a search shortcut hint (Ctrl K), bell icon. Task details open as a 480px side panel on the end side. Phone: bottom navigation with 5 items: My Day, Inbox, the raised orange "+" capture button in the center, Team, More.

RTL: in Arabic, mirror the whole layout (sidebar on the right, panel on the left, back arrows point right, chevrons mirror). Do NOT mirror numbers, clocks, checkmarks, ×, or the Raedat logo and chevron mark.

CONTENT: realistic, never lorem ipsum. Team: Hassan (Chairman), Yousif (Head of BD), Mohamed (Head of Technology), Ali and Noor (developers), Layla (Marketing Manager), Sara (Graphic Designer), Huda and Omar (marketing). Arabic names: حسن، يوسف، محمد، علي، نور، ليلى، سارة، هدى، عمر. Projects: "Gala 2026" (event, 15 Dec) / «حفل 2026», "Website Revamp" / «تجديد الموقع», "Q4 Campaign" / «حملة الربع الرابع». Today is Wednesday 28 October 2026.

AVOID: gradients, glassmorphism, illustrations or contour elements on working lists, colored side stripes on every card, orange text on white, orange in charts, the brand chevron used as a navigation arrow, pie/donut charts, dense tables on phones, ALL CAPS, emoji in the UI chrome.
```

---

## Screen blocks (paste one with the shared brief)

### Sign in — phone and desktop
```
SCREEN: Sign in. Page background #F6F5F8 with one large Raedat contour-line element (purple, thin lines) cropped off the top-end corner at low emphasis. Centered white card: Raedat bilingual logo lockup (رائدات / raedat with orange chevron), product name "Mahamm · مهام", one line "Your team's work, clear and on time." and a single purple button "Sign in with Microsoft" (Microsoft logo in the button). Language toggle "العربية" in the top corner. Then the dark version (page #0F0F0F, white wordmark) and the Arabic version.
```

### My Day — phone (English) then Arabic
```
SCREEN: "My Day" home on phone (390×844), English. Top: greeting "Good morning, Sara" + "Wednesday 28 October". A soft card "Plan your day · 1 minute" with a single primary (purple) button "Plan". Sections with small headings and counts: "Waiting for your review (1)", "Overdue (2)" (heading in danger color; each row shows quick actions: Today · New date · Hand over), "Today (4)" with the in-progress task at the top highlighted softly in purple with label "Working on · since 10:12", "This week (3)", collapsed "Waiting on others (2)", collapsed "4 done today ✓". Task row: status icon at start, title (can wrap to 2 lines), meta line in muted 13px: project · due · checklist 3/7 · badges; owner avatar at end only if not me. Bottom navigation with the raised orange "+" button. Then produce the same screen in Arabic (RTL, mirrored) and in dark mode.
```

### Capture — phone sheet
```
SCREEN: Capture bottom sheet on phone, opened from the "+" button. One large text field (16px+) with the typed text "Sponsor list for Chairman @Sara #Gala tomorrow !". Under the field, recognized parts shown as removable chips, each with a small Lucide icon (user, folder, calendar, flag) and an ×: "Sara", "Gala 2026", "Thu 29 Oct", "High". An autocomplete popover for @ shows people with avatar + their load ("4 due this week"). Collapsed secondary row: "Requested by · Description · Checklist · Private". Primary button "Add". After adding, a toast at bottom: "Added · Sent to Sara's inbox  [Undo]". Also show the Arabic version with text "قائمة الرعاة للرئيس @سارة #الحفل بكرة !".
```

### Inbox — phone
```
SCREEN: Inbox on phone. Tabs: "For me" (selected) / "Sent by me". Request cards: one pinned at top marked "From Chairman" (subtle purple-soft marker, not loud). Card: requester avatar + name + "12 min ago", task title, project chip, suggested date "Thu 29 Oct", a muted line "You have 4 tasks due this week". Buttons: "Accept" (primary), "Decline" (secondary), "⋯" (Merge, Ask). Show the Decline sheet as a second frame: reason chips "Not mine", "No capacity", "Need more info", "Other", optional note, "Send" button. Empty state frame: one cropped Raedat contour element in soft purple + small orange chevron + "Inbox zero. Nothing waiting for you."
```

### Task detail — desktop side panel
```
SCREEN: Desktop (1440×900) with My Day list on the left and a 480px task detail panel on the right (English). Panel: status pill "In Progress", title "Gala registration page", action buttons "Blocked", "Send for review", primary "Done". Properties grid: Owner Ali · Requested by Yousif · Project Gala 2026 · Due Thu 29 Oct · Priority High. Checklist 3/5 with a thin progress bar. Description in markdown style text. Activity timeline: comments prominent with avatars; system events small and muted ("Yousif changed due date to Thu 29 Oct · 09:14"). Comment box at bottom with @mention hint. Then the Arabic version (panel on the left, list on the right).
```

### Weekly Review — TV
```
SCREEN: "Weekly Review" presentation mode on a 1920×1080 meeting-room screen, section 2 of 5: "Needs a decision". Big type (18px base, 44px numbers). Top: section progress dots and section names. Rows: task title, owner avatar + name, "↻ 3" amber badge or "6d late" red, and inline buttons "New date", "Hand over", "Drop". A calm count at top: "5 tasks need a decision". Keyboard hint at bottom: "← → to move between sections". Light and dark versions.
```

### Overview dashboard — desktop and phone
```
SCREEN: Management "Overview" on desktop. Row of 4 stat tiles: "Done this week 31 ▲ 6 vs 4-week avg", "On-time rate 82% (last 4 weeks)", "Late now 4", "Blocked now 1" (late/blocked numbers in text color, with small red icon + label, not big red blocks). Then "Needs attention" list (max 5 rows, plain sentences: "Venue contract · Gala 2026 · 6 days late · Yousif", "Sara has 9 tasks due this week"). Then two charts side by side: "Completed per week" (12 thin purple bars #5818D3, 2px gaps, rounded data-ends, latest value labeled, hairline grid) and "Workload this week" (horizontal bars per person, all one purple color, a dashed soft-limit line labeled "Soft limit 6"). Then "Project health" list with segmented progress bars (green done #1F9D55, purple in progress #5818D3, blue in review #1C7ED6, empty track #E3E1EA = to do) and labels "On track / At risk / Off track". Each chart has a small "View as table" link. Also the phone version: tiles in a 2×2 grid, then Needs attention, charts below.
```
