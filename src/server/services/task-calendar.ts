import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  taskCalendarMonthRange,
  taskCalendarMonthSchema,
  type TaskCalendar,
} from "../../lib/task-calendar";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../lib/time";
import { visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const taskFields = {
  id: true,
  title: true,
  dueDate: true,
  dueTime: true,
  status: true,
  isPrivate: true,
  project: { select: { name: true } },
} satisfies Prisma.TaskSelect;

export async function readTaskCalendar(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  month: string | undefined,
  clock: Clock,
): Promise<TaskCalendar> {
  const today = todayInBusinessTz(taskInstant(clock));
  const input = taskCalendarMonthSchema.safeParse(month ?? today.slice(0, 7));
  if (!input.success) throw new TaskError("INVALID_INPUT");
  const { first, last } = taskCalendarMonthRange(input.data);
  const range = {
    gte: calendarDateToStorage(first),
    lte: calendarDateToStorage(last),
  };

  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const [tasks, holidays] = await Promise.all([
      transaction.task.findMany({
        where: {
          AND: [
            visibleTasksWhere(current),
            {
              ownerId: current.id,
              acceptance: "ACCEPTED",
              status: { not: "DROPPED" },
              dueDate: range,
            },
          ],
        },
        select: taskFields,
        orderBy: [
          { dueDate: "asc" },
          { dueTime: { sort: "asc", nulls: "last" } },
          { id: "asc" },
        ],
      }),
      transaction.holiday.findMany({
        where: { date: range },
        select: { date: true },
        orderBy: { date: "asc" },
      }),
    ]);
    return {
      actorId: current.id,
      today,
      month: input.data,
      holidays: holidays.map(({ date }) => calendarDateFromStorage(date)),
      tasks: tasks.map(({ dueDate, status, ...task }) => {
        if (!dueDate || status === "DROPPED")
          throw new TaskError("UNAVAILABLE");
        return { ...task, dueDate: calendarDateFromStorage(dueDate), status };
      }),
    };
  });
}
