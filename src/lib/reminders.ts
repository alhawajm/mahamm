import {
  calendarDateFromStorage,
  deadlineInstant,
  todayInBusinessTz,
  workingDaysBetween,
} from "./time";

export const reminderDetailsHeader = "x-mahamm-reminder-details";

export function handoffWorkingDays(
  createdAt: Date,
  handoffDate: string | undefined,
  today: string,
  holidays: ReadonlySet<string>,
): number {
  const start = handoffDate ?? todayInBusinessTz(createdAt);
  return start <= today ? workingDaysBetween(start, today, holidays) : 0;
}

export function overdueWorkingDays(
  dueDate: Date,
  dueTime: string | null,
  today: string,
  now: Date,
  holidays: ReadonlySet<string>,
): number | null {
  const deadline = calendarDateFromStorage(dueDate);
  return deadlineInstant(deadline, dueTime) < now
    ? workingDaysBetween(deadline, today, holidays)
    : null;
}
