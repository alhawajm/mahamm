# P1-02 · Projects readiness

P1-02a's privacy-safe project service/API is implemented and local verification is underway; [the validation record](p1-02a-validation.md) separates observed results from pending checks. The S09 Projects list and S10 status-grouped work UI remain P1-02b. Work proceeds on one subtask ID/PR at a time. This document records contracts and design direction, not a completed parent milestone or a released staff experience.

## Resolved contract

D-62 records the owner's choices: project owner/management may delete an empty project; archive/restore preserves tasks/history; project work and metrics are accepted-only; People combines the project owner with owners/helpers of visible accepted tasks. People is derived, not membership. All task-derived queries combine the project/ACCEPTED predicate with `visibleTasksWhere(actor)` using AND.

Deletion checks every task, including hidden/private, pending/declined and closed work, plus every recurrence definition. A generic conflict reveals no hidden counts. Archive/restore does not freeze existing task workflow or remove pins; new task links reject archived projects. Pins are actor-scoped, remain stored for archived projects and disappear from the active shell until restored. Department tags have set semantics; reordering the same IDs is a no-op.

Progress, open counts and health follow `05` §9 before task-list filters. Empty progress is 0. Event risk windows are inclusive Bahrain today..+7/+14, with no countdown risk solely from a past event. Project audit appends field names rather than content copies, atomically with each meaningful mutation. Services use fresh database actors, injected time and Serializable retries. Existing schema/dependencies suffice; there are no new scheduled jobs.

## P1-02a boundary

| Area                    | Contract / implementation boundary                                                                                                                                                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inputs and DTOs         | `src/lib/projects.ts`: strict create/update/archive/pin/filter schemas; calendar-date and ISO-instant output; no `searchText`.                                                                                                                                    |
| Service and transaction | `src/server/services/projects.ts`, `project-transaction.ts`; permissions remain in `src/server/auth/permissions.ts`.                                                                                                                                              |
| Metrics                 | Pure `src/lib/project-metrics.ts`, with explicit time/holidays/threshold; privacy/acceptance filtering stays enforced by the service.                                                                                                                             |
| Collection              | GET/POST `/api/projects`: list with department/type/mine filters; create. `mine` means project owner and should be labeled Owned by me.                                                                                                                           |
| Detail                  | GET/PATCH/DELETE `/api/projects/[projectId]`: accepted visible work, People and metrics; properties; empty-only deletion. GET supports owner/due/blocked filters; metrics/People remain project-wide.                                                             |
| Personal pin / archive  | POST `/api/projects/[projectId]/pin` with `{pinned}`; POST `/api/projects/[projectId]/archive` with `{archived}`. Actor comes from the server, never a submitted user/role.                                                                                       |
| Required evidence       | Permission/privacy/acceptance matrix, date/metric boundaries, no-ops, references, archive/task/pin preservation, empty-delete rules, audit rollback/concurrency and HTTP contract checks. Record actual results in the implementation handoff after running them. |

Parser-resolved `#project` linkage to the task API is part of P1-02a verification. The complete capture journey waits for P1-03; this dependency split is explicit in D-63 and the build plan. Basic STANDARD/EVENT/date CRUD uses existing fields. Board remains P1-09; advanced countdown/timeline/templates remain P3-05. Task detail and lifecycle UI remain their existing milestones.

## P1-02b design direction

This is a bounded application of [the UX method](ux-method.md) and the owner's request for a simple staff tool. Existing desk research and expert review guide the proposal; staff usability sessions and full Figma completion are not claimed.

- **S09:** prefer quiet scannable rows over repeated cards. Open project is the main journey; New project is secondary, becoming the primary empty-state action. Show pinned active projects, other active projects, then collapsed archived projects. Use compact real progress, owner, open count and health text/reason. Keep pin as a separate labeled control beside a semantic project link; preserve focus after pin reorder. Put edit/archive/restore/delete in More rather than repeating action buttons across every row.
- **Filters:** prefer one Filters trigger and selected chips over permanent rows of fields. Reveal only the documented department/type/Owned by me controls on S09 and owner/due/blocked controls on S10. Use existing Sheet/Select/Chip components and preserve filters on return. Distinguish an empty project from no matching results; offer Clear filters for the latter.
- **S10:** compact header with owner, department tags, health/reason, progress and derived People, then accepted tasks grouped by status. Keep closed history available; the board-specific seven-day cutoff does not apply. Avoid repeating the current project name on each task. No extra charts, membership controls, tabs or event timeline are needed here.
- **Create/edit:** use the existing Sheet, focus name first, and reveal optional metadata progressively. Preserve draft values after errors and focus the first invalid field. Provide only working actions. Until P1-03, capture availability remains readable text under D-53; task detail/lifecycle controls must not open placeholders or bypass reason/reviewer flows.
- **Component fit:** reuse SectionHeader, Sheet, Field/Input/Textarea, Select/Combobox, Chip, AvatarGroup, EmptyState and Skeleton. The current progress component's always-visible four-part legend is too busy for each project row; a compact accurate variant should stay within that component family. The current TaskRow's generic five-state cycle is unsuitable for lifecycle rules; use a static status composition for this milestone until its full interactions are implemented.

## UI verification to record during P1-02b

Verify en/ar × light/dark × 375/1440, keyboard-only operation and 200% text zoom, with long mixed-script project/person names. Cover row links and pin focus after reorder; filter apply/clear/Escape/focus restoration; create/edit errors and preserved draft; archive/restore/delete permissions and recovery; loading skeletons, read-error Retry, honest offline state, mutation rollback and toast feedback. Names use `bdi`, content uses `dir="auto"`, directional icons mirror, and controls retain 44px targets and visible focus.

Use the existing tokens and one primary action per screen. Project rows need no additional orange decoration. Permanent visual snapshots remain limited to `06` §11; responsive/accessibility checks and temporary review screenshots can validate these project screens without expanding that policy. Actual staff findings, checks, CI and release evidence belong in their subsequent review/handoff records.
