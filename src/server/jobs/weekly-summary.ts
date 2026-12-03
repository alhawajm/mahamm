import { z } from "zod";
import { isTimeOfDay } from "../../lib/quiet-hours";
import {
  calendarDateToStorage,
  startOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";
import {
  weeklySummaryNotificationPrefix,
  weeklySummaryNotificationType,
} from "../../lib/weekly-summary";
import { can } from "../auth/permissions";
import {
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";
import { isDue } from "./schedule";

export const weeklySummaryJob = "weeklySummary";
const scheduleKey = "summary.autoSendAt";
const scheduleSchema = z.strictObject({
  day: z.literal("SUNDAY"),
  time: z.custom<string>(isTimeOfDay),
});

export function weeklySummaryWindow(now: Date) {
  const weekStart = startOfWorkWeek(todayInBusinessTz(now));
  return { now, weekStart, runKey: `summary:${weekStart}` };
}

export async function runWeeklySummary(
  database: TaskDatabase,
  { now, weekStart, runKey }: ReturnType<typeof weeklySummaryWindow>,
) {
  const replay = { runKey, recorded: false, notified: 0 };
  const week = calendarDateToStorage(weekStart);
  return taskTransaction(database, async (transaction) => {
    const previous = await transaction.jobRun.findUnique({
      where: { runKey },
      select: { ok: true },
    });
    if (previous && previous.ok !== false) return replay;

    const [review, setting] = await Promise.all([
      transaction.weeklyReview.findUnique({
        where: { weekStart: week },
        select: { completedAt: true },
      }),
      transaction.setting.findUnique({
        where: { key: scheduleKey },
        select: { value: true },
      }),
    ]);
    const completedAt = review?.completedAt;
    const reviewCompletedAt =
      completedAt && completedAt <= now ? completedAt : null;
    const schedule = scheduleSchema.safeParse(setting?.value);
    const sendAt = schedule.success ? schedule.data.time : "12:00";
    // Friday and Saturday can complete an early review for the coming week.
    // The fallback still becomes due at that week's actual Sunday deadline.
    if (!reviewCompletedAt && !isDue(weekStart, sendAt, now)) return null;

    const published = await transaction.weeklySummary.findUnique({
      where: { weekStart: week },
      select: { weekStart: true },
    });
    if (published) return replay;

    const claim = previous
      ? await transaction.jobRun.updateMany({
          where: { runKey, ok: false },
          data: { finishedAt: null, ok: null },
        })
      : await transaction.jobRun.createMany({
          data: { job: weeklySummaryJob, runKey, startedAt: now },
          skipDuplicates: true,
        });
    if (!claim.count) return replay;

    const { captureWeeklySummary } = await import("../services/weekly-summary");
    const snapshot = await captureWeeklySummary(
      transaction,
      weekStart,
      now,
      reviewCompletedAt,
    );
    await transaction.weeklySummary.create({
      data: { weekStart: week, publishedAt: now, snapshot },
    });

    const people = await transaction.user.findMany({
      where: { active: true },
      select: { id: true, active: true, role: true },
      orderBy: { id: "asc" },
    });
    const notices = people
      .filter((person) => can(person, "overview.read"))
      .map(({ id }) => ({
        userId: id,
        type: weeklySummaryNotificationType,
        data: { weekStart },
        dedupeKey: `${weeklySummaryNotificationPrefix}${id}:${weekStart}`,
        createdAt: now,
      }));
    const notified = notices.length
      ? (
          await transaction.notification.createMany({
            data: notices,
            skipDuplicates: true,
          })
        ).count
      : 0;

    await transaction.jobRun.update({
      where: { runKey },
      data: {
        ok: true,
        finishedAt: now,
        details: previous
          ? { notified, recoveredFromFailure: true }
          : { notified },
      },
    });
    return { runKey, recorded: true, notified };
  });
}
