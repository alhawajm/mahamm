import {
  addCalendarDays,
  calendarWeekday,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
} from "./time";

export function weeklyReviewPeriod(now: Date) {
  const today = todayInBusinessTz(now);
  const weekStart = startOfWorkWeek(today);
  return {
    today,
    weekStart,
    weekEnd: endOfWorkWeek(today),
    previousWeekStart: addCalendarDays(weekStart, -7),
    upcomingEventThrough: addCalendarDays(today, 30),
    highlighted: calendarWeekday(today) === 0,
  };
}
