import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { defaultQuietHours, isTimeOfDay } from "../../lib/quiet-hours";
import {
  calendarDateToStorage,
  deadlineInstant,
  isWorkingDay,
  todayInBusinessTz,
} from "../../lib/time";
import { taskInstant } from "../services/task-transaction";

export type BusinessDay = {
  now: Date;
  date: string;
  workingDay: boolean;
};

export async function readBusinessDay(
  database: Pick<Prisma.TransactionClient, "holiday">,
  clock: Clock,
): Promise<BusinessDay> {
  const now = taskInstant(clock);
  const date = todayInBusinessTz(now);
  const workingDay =
    isWorkingDay(date, new Set()) &&
    !(await database.holiday.findUnique({
      where: { date: calendarDateToStorage(date) },
      select: { date: true },
    }));
  return { now, date, workingDay };
}

export async function readJobSchedule(
  database: Pick<Prisma.TransactionClient, "holiday" | "setting">,
  clock: Clock,
) {
  const [day, rows] = await Promise.all([
    readBusinessDay(database, clock),
    database.setting.findMany({
      where: { key: { in: ["quiet.start", "quiet.end"] } },
      select: { key: true, value: true },
    }),
  ]);
  const settings = new Map(rows.map(({ key, value }) => [key, value]));
  const start = settings.get("quiet.start");
  const end = settings.get("quiet.end");
  return {
    ...day,
    defaultQuietStart: isTimeOfDay(start) ? start : defaultQuietHours.start,
    defaultQuietEnd: isTimeOfDay(end) ? end : defaultQuietHours.end,
  };
}

export function isDue(date: string, time: string, now: Date): boolean {
  return isTimeOfDay(time) && deadlineInstant(date, time) <= now;
}
