import { TZDate } from "@date-fns/tz";
import { addDays } from "date-fns/addDays";
import {
  addWorkingDays,
  BUSINESS_TZ,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";

export type CalendarQuickDates = Readonly<{
  today: string;
  tomorrow: string;
  thursday: string;
  nextWeek: string;
}>;

const noHolidays: ReadonlySet<string> = new Set();

/** Presentation shortcuts retain explicit calendar dates, including nonworking dates. */
export function calendarQuickDates(
  today: string,
  holidays: readonly string[] = [],
): CalendarQuickDates {
  addWorkingDays(today, 0, new Set(holidays));
  const day = new TZDate(`${today}T12:00:00.000Z`, BUSINESS_TZ);
  const start = startOfWorkWeek(today);
  return {
    today,
    tomorrow: todayInBusinessTz(addDays(day, 1)),
    thursday: endOfWorkWeek(today),
    // Week anchors never move for holidays. Sunday itself means the following Sunday.
    nextWeek: start > today ? start : addWorkingDays(start, 5, noHolidays),
  };
}
