import { notificationDedupeKey } from "../../lib/notification-events";
import {
  addCalendarDays,
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
} from "../../lib/time";
import {
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";
import type { BusinessDay } from "./schedule";

const oneHour = 60 * 60 * 1000;
export const dueSoonJob = "dueSoon";

export function dueSoonDeadline(
  dueDate: Date | null,
  dueTime: string | null,
  now: Date,
) {
  if (!dueDate || !dueTime) return null;
  const deadline = deadlineInstant(calendarDateFromStorage(dueDate), dueTime);
  const remaining = deadline.getTime() - now.getTime();
  return remaining > 0 && remaining <= oneHour ? deadline.toISOString() : null;
}

/** Push-only notices use a unique key for the owner and scheduled deadline. */
export async function queueDueSoon(
  database: TaskDatabase,
  { now, date, workingDay }: BusinessDay,
) {
  if (!workingDay) return;
  await taskTransaction(database, async (transaction) => {
    const tasks = await transaction.task.findMany({
      where: {
        acceptance: "ACCEPTED",
        status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] },
        dueDate: {
          gte: calendarDateToStorage(date),
          lte: calendarDateToStorage(addCalendarDays(date, 1)),
        },
        dueTime: { not: null },
        owner: { active: true, pushSubscriptions: { some: {} } },
      },
      select: { id: true, ownerId: true, dueDate: true, dueTime: true },
    });
    const notices = tasks.flatMap((task) => {
      const deadline = dueSoonDeadline(task.dueDate, task.dueTime, now);
      return deadline
        ? [
            {
              userId: task.ownerId,
              type: "DUE_SOON",
              taskId: task.id,
              data: { deadline },
              dedupeKey: notificationDedupeKey(
                "DUE_SOON",
                [task.id, deadline],
                task.ownerId,
              ),
              createdAt: now,
              pushHeldAt: now,
            },
          ]
        : [];
    });
    if (notices.length)
      await transaction.notification.createMany({
        data: notices,
        skipDuplicates: true,
      });
  });
}
