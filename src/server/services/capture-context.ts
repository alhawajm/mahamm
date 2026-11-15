import type { Clock } from "../../lib/clock";
import {
  captureUndoWindowSecondsSchema,
  type CaptureContextDto,
} from "../../lib/capture-context";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

export type CaptureContextDatabase = TaskDatabase;

/** Minimal active lookups and authorized aggregates, never task content. */
export async function getCaptureContext(
  database: CaptureContextDatabase,
  actor: Actor | null | undefined,
  clock: Clock,
): Promise<CaptureContextDto> {
  const now = taskInstant(clock);
  const today = todayInBusinessTz(now);
  const start = startOfWorkWeek(today);
  const end = endOfWorkWeek(today);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const [users, projects, holidays, setting] = await Promise.all([
      transaction.user.findMany({
        where: { active: true },
        select: { id: true, nameEn: true, nameAr: true },
        orderBy: [{ nameEn: "asc" }, { id: "asc" }],
      }),
      transaction.project.findMany({
        where: { status: "ACTIVE" },
        select: { id: true, name: true, status: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      transaction.holiday.findMany({
        select: { date: true },
        orderBy: { date: "asc" },
      }),
      transaction.setting.findUnique({
        where: { key: "undo.windowSeconds" },
        select: { value: true },
      }),
    ]);
    const undo = captureUndoWindowSecondsSchema.safeParse(
      setting ? setting.value : 5,
    );
    if (!undo.success) throw new TaskError("UNAVAILABLE");
    const authorized = users
      .filter((user) => can(current, "stats.read", { userId: user.id }))
      .map(({ id }) => id);
    const tasks = await transaction.task.findMany({
      where: {
        AND: [
          visibleTasksWhere(current),
          {
            ownerId: { in: authorized },
            acceptance: "ACCEPTED",
            status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] },
            OR: [
              {
                dueDate: {
                  gte: calendarDateToStorage(start),
                  lte: calendarDateToStorage(end),
                },
              },
              { dueDate: { lte: calendarDateToStorage(today) } },
            ],
          },
        ],
      },
      select: { ownerId: true, dueDate: true, dueTime: true },
    });
    const counts = new Map(authorized.map((id) => [id, 0]));
    for (const task of tasks) {
      if (!task.dueDate) continue;
      const date = calendarDateFromStorage(task.dueDate);
      if (
        (date >= start && date <= end) ||
        deadlineInstant(date, task.dueTime).getTime() < now.getTime()
      )
        counts.set(task.ownerId, (counts.get(task.ownerId) ?? 0) + 1);
    }
    return {
      currentUserId: current.id,
      now: now.toISOString(),
      today,
      users: users.map((user) => ({
        ...user,
        workloadCount: counts.get(user.id) ?? null,
      })),
      projects: projects.map((project) => ({
        ...project,
        status: "ACTIVE" as const,
      })),
      holidays: holidays.map(({ date }) => calendarDateFromStorage(date)),
      undoWindowSeconds: undo.data,
    };
  });
}
