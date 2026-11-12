# P1-02b · Projects list and status-grouped work

The S09/S10 UI is implemented and QA is underway against [the build-plan criteria](07-build-plan.md). This snapshot records initial evidence and fixes; it does not mark P1-02b or the parent Projects milestone complete. Final regression, CI and deployed-revision evidence remain pending.

## Implemented scope

`src/features/projects` supplies quiet project rows, compact real progress/health, derived People and static accepted-task status sections. Existing Sheet/Select/Checkbox/menu primitives support progressive filters, name-first create/edit, personal pins, archive/restore and empty-only deletion. Forms/dialogs live outside keyed rows so optimistic reorder/filter changes do not discard drafts. Errors are localized, failed mutations roll back, offline saves retain drafts, and keyboard focus has explicit recovery paths. Event dates use localized day/month/year with Western digits.

The planned TanStack Query dependency is pinned at 5.107.1 (React 19 compatible; two packages and 24 lockfile lines). The provider scopes cache identity by actor/role. A mutation lock covers optimistic changes, request, rollback/confirmation and reconciliation; adjacent actor caches stay separate. Pin/archive toast Retry invokes the complete UI handler. Save/deletion retries stay inside their retained form/dialog, preserving validation and navigation behavior. This introduces no product permission changes (D-64).

Capture remains P1-03; task detail is P1-06, Board P1-09 and advanced event countdown/timeline/templates P3-05. The task list has no fake Add, detail or state-cycle controls and no board-specific closed-history cutoff. Existing service privacy/acceptance rules remain authoritative.

## Observed evidence and open checks

| Check | Current evidence / boundary |
| --- | --- |
| Static checks | Local lint, full typecheck, formatting and design-token/RTL guards passed. Final post-fix gates remain to be recorded. |
| Query cache unit cases | **12 passed**, covering actor separation, filtered-list movement/insertion, snapshot rollback and serialization through reconciliation. This focused result is not a complete unit/integration run claim. |
| English layout / accessibility | **Four** initial light/dark × 375/1440 cases passed layout and axe checks. Arabic and final post-fix matrix evidence remain pending. |
| Initial UI run | **18 configured: 5 passed, 5 failed, 8 not run.** This is the initial run, not the expected final outcome. |
| Back-link selection | The ambiguous list/detail test selector was corrected. A selector fix alone does not prove the journey passes. |
| Create navigation | A refresh/push race after creation was identified and the source correction implemented. The fixed create journey awaits verification. |
| Retry / API-page boundary | Retry behavior and a page-404 fallback observed around API/view navigation remain under active diagnosis. No root cause or passing recovery result is asserted here. |
| Visual review | First English light 1440 screenshot received expert review: calm, scannable rows. The raw event-date display was corrected to a localized date. This is one expert screenshot review, not a completed visual matrix or staff study. |
| Complete regression / production build / CI / release | Pending final evidence; record exact observed results and deployed revision in the task handoff. |

The browser cases use synthetic owned project/task fixtures and fixture-only sign-in in an explicit `_test` database. Coverage includes project create/open/edit/pin/archive/restore/delete, documented filters, draft preservation, rollback, delayed loading/read recovery, offline behavior and privacy-safe task/People/count displays. Configured coverage is not itself passing evidence.

`// TODO(ar-review)`: native review of Arabic health/count wording and project form/recovery copy remains a follow-up. Arabic strings exist in JSON without comment syntax; native copy approval is not claimed. The bounded design rationale and its research limits are in [the UX method](ux-method.md). No new staff study or completed Figma handoff is claimed.
