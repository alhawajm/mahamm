import type { Prisma } from "../../generated/prisma/client";
import type {
  AdminHoliday,
  AdminHolidays,
  AdminHolidayUpdate,
} from "../../lib/admin-holidays";
import { calendarDateFromStorage, calendarDateToStorage } from "../../lib/time";
import type { Actor } from "../auth/permissions";
import { adminTransaction } from "./admin-settings";
import { TaskError, type TaskDatabase } from "./task-transaction";

async function readHolidays(
  transaction: Prisma.TransactionClient,
): Promise<AdminHolidays> {
  const holidays = await transaction.holiday.findMany({
    select: { date: true, nameEn: true, nameAr: true },
    orderBy: { date: "asc" },
  });
  return {
    holidays: holidays.map(({ date, ...names }) => ({
      ...names,
      date: calendarDateFromStorage(date),
    })),
  };
}

function storage(row: AdminHoliday) {
  return { ...row, date: calendarDateToStorage(row.date) };
}

export function getAdminHolidays(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null,
) {
  return adminTransaction(database, actor, readHolidays);
}

export function createAdminHoliday(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null,
  holiday: AdminHoliday,
) {
  return adminTransaction(database, actor, async (transaction) => {
    await transaction.holiday.create({
      data: storage(holiday),
      select: { date: true },
    });
    return readHolidays(transaction);
  });
}

export function updateAdminHoliday(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null,
  { previous, updated }: AdminHolidayUpdate,
) {
  return adminTransaction(database, actor, async (transaction) => {
    const { count } = await transaction.holiday.updateMany({
      where: storage(previous),
      data: storage(updated),
    });
    if (count !== 1) throw new TaskError("CONFLICT");
    return readHolidays(transaction);
  });
}

export function deleteAdminHoliday(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null,
  previous: AdminHoliday,
) {
  return adminTransaction(database, actor, async (transaction) => {
    const { count } = await transaction.holiday.deleteMany({
      where: storage(previous),
    });
    if (count !== 1) throw new TaskError("CONFLICT");
    return readHolidays(transaction);
  });
}
