# P0-03 · Time and clock validation

The shared time helpers implement the documented Bahrain business calendar without reading ambient time. The clock boundary supports real application time and immutable fixed test instants. No screen, task query, scheduler or notification behavior is added.

| Acceptance criterion | Evidence |
|---|---|
| Bahrain day and work-week boundaries | Tests cover the UTC 21:00 business-midnight boundary, all seven weekdays, Friday/Saturday mapping to the next Sunday/Thursday, year boundaries and leap dates. |
| Holidays and working-day arithmetic | Forward intervals exclude the start/include the end; signed offsets skip Friday/Saturday and holidays. Same-day, zero-offset, negative-offset and holiday/weekend combinations are tested. Inputs remain unchanged. |
| Effective deadline | Missing/null time means exactly 23:59:00 Bahrain, or 20:59:00 UTC for modern dates. Explicit midnight falls at 21:00 UTC on the previous calendar day; other times preserve minutes and zero seconds. |
| Injectable clock | Tests verify the real clock boundary, fixed time independent of ambient changes, invalid-instant rejection, and defensive copies protecting input/output mutation. |
| Host independence and invalid input | Identical results under UTC, America/New_York and Pacific/Honolulu child processes. Invalid calendar dates/times, unsupported ranges, reversed intervals, unsafe offsets, historical nonexistent wall times and timezone-projection overflow are rejected. |
| Coverage | 149 focused time/clock tests; 100% statements (78/78), branches (59/59), functions (17/17) and lines (71/71). This exceeds the required 95%. |

The calendar API accepts years 0001–9999 and explicit `ReadonlySet<string>` holiday dates. Holiday dates affect working-day membership, not week anchors. Only `systemClock.now()` reads the ambient wall clock; all rule helpers receive explicit values. API validation and ordered-interval contracts are recorded in D-37 and `05-data-model-and-rules.md` §1.

The implementation uses the documented `date-fns` 4.4.0 and `@date-fns/tz` 1.5.0 libraries. Date-only math uses UTC surrogates; business instants use the explicit IANA timezone. Default Monday–Friday library business-day functions are not used. Final deadline offset validation prevents silent shifts across historical timezone gaps, and strict HH:mm validation rejects trailing newline characters.

Final local verification passes frozen install, lint/format, types, all 218 unit/integration tests, production build, all 76 enumerated contrast checks and eight English/Arabic × theme × viewport browser smoke tests with zero axe violations.

Files are grouped into shared helpers (`src/lib/clock.ts`, `src/lib/time.ts`), independent calendar/clock unit tests, pinned dependencies and contract/development notes. Implementation and verification commits keep the single-task PR reviewable. Full project gates and hosted CI results are attached to that PR.

No new UI strings or Arabic copy require review. Services must supply actual `Holiday` dates and inject a clock as they are implemented; job execution and reminders remain later build-plan tasks.
