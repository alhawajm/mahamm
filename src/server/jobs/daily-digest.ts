import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { dailyDigestNotificationKeyPrefix } from "../../lib/notifications";
import {
  calendarDateToStorage,
  deadlineInstant,
  isWorkingDay,
  todayInBusinessTz,
} from "../../lib/time";
import { can } from "../auth/permissions";
import { readDigestContent } from "../services/digest-content";
import {
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";

type DigestDatabase = TaskDatabase &
  Pick<Prisma.TransactionClient, "holiday" | "user">;

const digestTimeFormat = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function isDue(date: string, time: string, now: Date) {
  return digestTimeFormat.test(time) && deadlineInstant(date, time) <= now;
}

async function postDailyDigest(
  database: TaskDatabase,
  userId: string,
  date: string,
  now: Date,
) {
  const runKey = `${dailyDigestNotificationKeyPrefix}${userId}:${date}`;
  return taskTransaction(database, async (transaction) => {
    const recipient = await transaction.user.findFirst({
      where: { id: userId, active: true, digestEnabled: true },
      select: { id: true, active: true, role: true, digestTime: true },
    });
    if (
      !recipient ||
      !can(recipient, "task.create") ||
      !isDue(date, recipient.digestTime, now)
    )
      return null;

    if (
      await transaction.jobRun.findUnique({
        where: { runKey },
        select: { id: true },
      })
    )
      return null;

    if (
      await transaction.holiday.findUnique({
        where: { date: calendarDateToStorage(date) },
        select: { date: true },
      })
    )
      return null;

    const content = await readDigestContent(transaction, recipient, now);
    const state = content.sections.length ? "notified" : "empty";
    // Checkpoint even an empty result. Roll back both records on any write failure.
    const run = await transaction.jobRun.createMany({
      data: [
        {
          job: "digest",
          runKey,
          startedAt: now,
          finishedAt: now,
          ok: true,
          details: { state },
        },
      ],
      skipDuplicates: true,
    });
    if (!run.count) return null;
    if (state === "empty") return state;
    const notice = await transaction.notification.createMany({
      data: [
        { userId, type: "DAILY_DIGEST", dedupeKey: runKey, createdAt: now },
      ],
      skipDuplicates: true,
    });
    return notice.count ? state : null;
  });
}

export async function runDailyDigest(database: DigestDatabase, clock: Clock) {
  const now = taskInstant(clock);
  const date = todayInBusinessTz(now);
  const workingDay =
    isWorkingDay(date, new Set()) &&
    !(await database.holiday.findUnique({
      where: { date: calendarDateToStorage(date) },
      select: { date: true },
    }));
  const totals = { date, workingDay, notified: 0, empty: 0, failed: 0 };
  if (!workingDay) return totals;

  const eligible = await database.user.findMany({
    where: { active: true, digestEnabled: true },
    select: { id: true, digestTime: true },
    orderBy: { id: "asc" },
  });
  for (const { id, digestTime } of eligible) {
    if (!isDue(date, digestTime, now)) continue;
    try {
      const outcome = await postDailyDigest(database, id, date, now);
      if (outcome) totals[outcome]++;
    } catch {
      // A subsequent tick can retry. Log only aggregate failures.
      totals.failed++;
    }
  }
  return totals;
}
