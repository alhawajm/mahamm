import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { dailyDigestNotificationKeyPrefix } from "../../lib/notifications";
import { calendarDateToStorage } from "../../lib/time";
import { can } from "../auth/permissions";
import { readDigestContent } from "../services/digest-content";
import {
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";
import { recordJobFailure } from "./job-failure";
import { isDue, readBusinessDay, type BusinessDay } from "./schedule";

type DigestDatabase = TaskDatabase &
  Pick<Prisma.TransactionClient, "holiday" | "user">;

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

    const previous = await transaction.jobRun.findUnique({
      where: { runKey },
      select: { ok: true },
    });
    if (previous && previous.ok !== false) return null;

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
    const outcome = { finishedAt: now, ok: true, details: { state } };
    const run = previous
      ? await transaction.jobRun.updateMany({
          where: { runKey, ok: false },
          data: {
            ...outcome,
            details: { state, recoveredFromFailure: true },
          },
        })
      : await transaction.jobRun.createMany({
          data: { job: "digest", runKey, startedAt: now, ...outcome },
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

export async function runDailyDigest(
  database: DigestDatabase,
  clock: Clock,
  day?: BusinessDay,
) {
  const { now, date, workingDay } =
    day ?? (await readBusinessDay(database, clock));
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
      // Record the failure after rollback, allowing a later tick to retry.
      await taskTransaction(database, (transaction) =>
        recordJobFailure(
          transaction,
          "digest",
          `${dailyDigestNotificationKeyPrefix}${id}:${date}`,
          now,
        ),
      );
      totals.failed++;
    }
  }
  return totals;
}
