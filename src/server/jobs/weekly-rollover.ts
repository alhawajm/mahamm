import {
  addCalendarDays,
  calendarDateToStorage,
  calendarWeekday,
  todayInBusinessTz,
} from "../../lib/time";
import {
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";
import { isDue } from "./schedule";

export const weeklyRolloverJob = "rollover";

type WeeklyRolloverWindow = Readonly<{
  now: Date;
  weekEnd: string;
  runKey: string;
}>;

export function weeklyRolloverWindow(now: Date): WeeklyRolloverWindow | null {
  const today = todayInBusinessTz(now);
  // The work-week anchors stay fixed even during a holiday week.
  if (calendarWeekday(today) !== 5 || !isDue(today, "00:05", now)) return null;
  const weekEnd = addCalendarDays(today, -1);
  return { now, weekEnd, runKey: `${weeklyRolloverJob}:${weekEnd}` };
}

export async function runWeeklyRollover(
  database: TaskDatabase,
  { now, weekEnd, runKey }: WeeklyRolloverWindow,
) {
  const replay = { runKey, recorded: false, rolledOver: 0 };
  return taskTransaction(database, async (transaction) => {
    const previous = await transaction.jobRun.findUnique({
      where: { runKey },
      select: { ok: true },
    });
    if (previous && previous.ok !== false) return replay;

    // Claim the week and finish the task changes and audit in one transaction.
    if (!previous) {
      const claim = await transaction.jobRun.createMany({
        data: { job: weeklyRolloverJob, runKey, startedAt: now },
        skipDuplicates: true,
      });
      if (!claim.count) return replay;
    }

    const tasks = await transaction.task.updateManyAndReturn({
      where: {
        acceptance: "ACCEPTED",
        status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] },
        dueDate: { lte: calendarDateToStorage(weekEnd) },
      },
      data: { rolloverCount: { increment: 1 }, updatedAt: now },
      select: {
        id: true,
        projectId: true,
        rolloverCount: true,
        isPrivate: true,
      },
    });
    if (tasks.length) {
      await transaction.activity.createMany({
        data: tasks.map(({ id, projectId, rolloverCount }) => ({
          taskId: id,
          projectId,
          actorId: null,
          type: "ROLLED_OVER",
          createdAt: now,
          data: { count: rolloverCount, weekEnd },
        })),
      });
    }

    const rolledOver = tasks.filter(({ isPrivate }) => !isPrivate).length;
    await transaction.jobRun.update({
      where: { runKey },
      data: {
        ok: true,
        finishedAt: now,
        details: previous
          ? { rolledOver, recoveredFromFailure: true }
          : { rolledOver },
      },
    });
    return { runKey, recorded: true, rolledOver };
  });
}
