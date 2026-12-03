import {
  addCalendarDays,
  calendarWeekday,
  deadlineInstant,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
  workingDaysBetween,
} from "./time";

const historyWeeks = 12;
const comparisonWeeks = 4;

export interface MetricCompletion {
  completedAt: Date;
  startedAt: Date | null;
  deadlineAt: Date | null;
}

export function completionPeriods(now: Date) {
  const today = todayInBusinessTz(now);
  const weekStart = startOfWorkWeek(today);
  const historyStart = addCalendarDays(weekStart, -historyWeeks * 7);
  return {
    today,
    weekStart,
    weekEnd: endOfWorkWeek(today),
    monthStartAt: deadlineInstant(today.slice(0, 8) + "01", "00:00"),
    historyStartAt: deadlineInstant(historyStart, "00:00"),
    historyWeekStarts: Array.from({ length: historyWeeks }, (_, index) =>
      addCalendarDays(historyStart, index * 7),
    ),
  };
}

/** Callers supply current completions for accepted tasks visible to the viewer. */
export function completionMetrics(
  completions: readonly MetricCompletion[],
  now: Date,
  holidays: ReadonlySet<string>,
) {
  const period = completionPeriods(now);
  const comparisonStart = addCalendarDays(
    period.weekStart,
    -comparisonWeeks * 7,
  );
  const durationStart = addCalendarDays(period.today, -29);
  const weekCounts = new Map(
    period.historyWeekStarts.map((start) => [start, 0]),
  );
  let doneThisWeek = 0;
  let doneThisMonth = 0;
  let onTime = 0;
  let durationSamples = 0;
  let totalWorkingDays = 0;

  for (const { completedAt, startedAt, deadlineAt } of completions) {
    if (completedAt > now) continue;
    const date = todayInBusinessTz(completedAt);

    if (completedAt >= period.monthStartAt) doneThisMonth++;
    if (date >= durationStart && startedAt && startedAt <= completedAt) {
      totalWorkingDays += workingDaysBetween(
        todayInBusinessTz(startedAt),
        date,
        holidays,
      );
      durationSamples++;
    }

    // Calendar months include weekends. Work-week comparisons end on Thursday.
    if (calendarWeekday(date) > 4) continue;
    const week = startOfWorkWeek(date);
    if (week === period.weekStart) doneThisWeek++;

    const count = weekCounts.get(week);
    if (count === undefined) continue;
    weekCounts.set(week, count + 1);
    if (week >= comparisonStart && deadlineAt && completedAt <= deadlineAt)
      onTime++;
  }

  const completedByWeek = Array.from(weekCounts, ([weekStart, count]) => ({
    weekStart,
    count,
  }));
  const comparisonCompleted = completedByWeek
    .slice(-comparisonWeeks)
    .reduce((sum, { count }) => sum + count, 0);

  return {
    doneThisWeek,
    doneThisMonth,
    priorFourWeekAverage: comparisonCompleted / comparisonWeeks,
    onTime: {
      onTime,
      completed: comparisonCompleted,
      rate: comparisonCompleted === 0 ? null : onTime / comparisonCompleted,
    },
    averageWorkingDays:
      durationSamples === 0 ? null : totalWorkingDays / durationSamples,
    completedByWeek,
  };
}
