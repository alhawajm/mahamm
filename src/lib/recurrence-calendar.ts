import {
  addCalendarDays,
  addWorkingDays,
  calendarWeekday,
  deadlineInstant,
  isWorkingDay,
  todayInBusinessTz,
} from "./time";

export type WeeklyRecurrencePattern = Readonly<{
  weekdays: readonly number[];
  everyNWeeks: number;
}>;

function patternWeekdays(pattern: WeeklyRecurrencePattern): number[] {
  if (
    !Number.isSafeInteger(pattern.everyNWeeks) ||
    pattern.everyNWeeks < 1 ||
    !Number.isSafeInteger(pattern.everyNWeeks * 7)
  )
    throw new RangeError(
      "Recurrence frequency must be a positive whole number of weeks.",
    );
  if (!Array.isArray(pattern.weekdays))
    throw new RangeError("Recurrence requires selected weekdays.");

  // A persisted pattern may include legacy weekend days or repeated selections.
  const weekdays = [...new Set(pattern.weekdays)];
  if (
    !weekdays.length ||
    weekdays.some((day) => !Number.isSafeInteger(day) || day < 0 || day > 6)
  )
    throw new RangeError(
      "Recurrence weekdays must be numbered Sunday 0 through Saturday 6.",
    );
  return weekdays.sort((first, second) => first - second);
}

/** Treat the anchor's Sunday-based calendar week as the first scheduled week. */
export function firstRecurrenceNominalDate(
  anchorDate: string,
  pattern: WeeklyRecurrencePattern,
  inclusive = true,
): string {
  const weekdays = patternWeekdays(pattern);
  const anchorWeekday = calendarWeekday(anchorDate);
  const firstDay = anchorWeekday + (inclusive ? 0 : 1);
  const sameWeek = weekdays.find((day) => day >= firstDay);
  const offset = sameWeek ?? pattern.everyNWeeks * 7 + weekdays[0];
  return addCalendarDays(anchorDate, offset - anchorWeekday);
}

/** Advance from the scheduled date, preserving the weekday and multiweek cycle. */
export function nextRecurrenceNominalDate(
  nominalDate: string,
  pattern: WeeklyRecurrencePattern,
): string {
  return firstRecurrenceNominalDate(nominalDate, pattern, false);
}

/** Resolve just one occurrence's due date without changing its schedule. */
export function snapRecurrenceDueDate(
  nominalDate: string,
  holidays: ReadonlySet<string>,
): string {
  return isWorkingDay(nominalDate, holidays)
    ? nominalDate
    : addWorkingDays(nominalDate, -1, holidays);
}

export function recurrenceRunWindow(now: Date) {
  const today = todayInBusinessTz(now);
  if (now < deadlineInstant(today, "00:10")) return null;
  return { today, now, runKey: `recur:${today}` };
}

/** Dates before the next workday can all become due today or earlier. */
export function recurrenceNominalHorizon(
  today: string,
  holidays: ReadonlySet<string>,
): string {
  return addCalendarDays(addWorkingDays(today, 1, holidays), -1);
}

/** Preserve each scheduled date so a caller can resolve same-day collisions. */
export function* recurrenceCandidatesThrough(
  nextDate: string,
  horizon: string,
  pattern: WeeklyRecurrencePattern,
  holidays: ReadonlySet<string>,
) {
  // Validate the boundaries before comparing their calendar strings.
  calendarWeekday(nextDate);
  calendarWeekday(horizon);
  for (
    let nominalDate = nextDate;
    nominalDate <= horizon;
    nominalDate = nextRecurrenceNominalDate(nominalDate, pattern)
  ) {
    yield {
      nominalDate,
      dueDate: snapRecurrenceDueDate(nominalDate, holidays),
    };
    if (nominalDate === horizon) break;
  }
}
