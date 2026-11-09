# Mahamm daily-flow design preview

Interactive design preparation for My Day and Capture, using the approved Mahamm name, Raedat assets, Tajawal/Montserrat, and `../tokens.css`. This is a review artifact, not the Next.js application or an implementation of the complete task services/parser.

From the project root, run:

```powershell
python -m http.server 4180 --bind 127.0.0.1
```

Open <http://127.0.0.1:4180/design/preview/>. The current preparation session already has this server running locally.

The review controls switch English/Arabic, Light/Dark/System, and phone/desktop framing. The fixture is Sara's day on Wednesday 28 October 2026; it does not use the current calendar date.

## Review flow

1. My Day shows the plan card, reviews, overdue work, today's tasks, this week's work, and collapsed Waiting on others/Done today sections. Phone navigation keeps capture in thumb reach; desktop shows the week/inbox column.
2. Open Add a task using the orange phone button, desktop capture bar, or `N` / `/` outside a field.
3. Try `Sponsor list @Ali #Gala tomorrow !` or `قائمة الرعاة @علي #الحفل بكرة !`. Four live chips illustrate person, project, date, and priority recognition. This example assigns to Ali; it should show an Inbox receipt rather than add accepted work to Sara's lists.
4. More details reveals Requested by, Description, Checklist, and Private without competing with the primary capture field.
5. Add keeps the dialog open and returns focus to the field. Undo is available for five seconds. Escape closes the dialog and returns focus.
6. Try planning, task status changes, task details, and explicit date decisions. These update temporary in-memory review data only. Reload resets the fixture.

Other navigation destinations are visibly disabled for this focused review. No account setup, authentication, API, persistent storage, email, push, or service-worker behavior is implemented here. The capture recognizer intentionally covers the shown examples only; P0-09 remains responsible for the complete bilingual parser and golden tests.

## Design source and status

[Figma design file](https://www.figma.com/design/OgDLLHBcSXIKa8SjV7NhuP)

The Figma file contains brand foundations, 184 token variables, 20 bilingual text styles, core component variants, original brand/Lucide assets, and reusable daily-flow compositions. Its Starter plan permits one variable mode per collection, so Light and Dark use separate semantic collections with matching CSS token names.

The Figma MCP Starter tool allowance was reached before the sixteen full-screen compositions could be created. The local preview continues that screen review. D-01 and D-02 remain in progress; the complete library and all specified screens/states have not been signed off.

Browser checks and screenshots are generated under ignored `design/.local/verification/`. Verification covers the preview's behavior and appearance; it does not establish production application quality gates.

Fonts are self-hosted under `fonts/` with OFL licenses, exact package provenance, and integrity hashes. Lucide sources under `icons/` retain the ISC license and provenance; `icons.js` embeds those same editable SVG sources for a network-independent preview. Arabic copy is draft and needs native review before production rollout.
