import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { buildDigestContent, type DigestContent } from "../../lib/digest";
import {
  addCalendarDays,
  calendarDateToStorage,
  calendarWeekday,
  deadlineInstant,
  todayInBusinessTz,
} from "../../lib/time";
import { visibleTasksWhere, type Actor } from "../auth/permissions";
import { receivingRequestsWhere } from "./inbox";
import {
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const select = {
  id: true,
  title: true,
  ownerId: true,
  reviewerId: true,
  status: true,
  acceptance: true,
  priority: true,
  dueDate: true,
  dueTime: true,
  createdAt: true,
  requester: { select: { role: true } },
} satisfies Prisma.TaskSelect;

export async function getDigestContent(
  database: TaskDatabase,
  actor: Actor,
  clock: Clock,
): Promise<DigestContent> {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    return readDigestContent(transaction, current, now);
  });
}

/** Read against the same transaction that established the current recipient. */
export async function readDigestContent(
  transaction: Prisma.TransactionClient,
  current: Actor,
  now: Date,
): Promise<DigestContent> {
  const today = todayInBusinessTz(now);
  const rollovers =
    calendarWeekday(today) === 0
      ? await transaction.activity.findMany({
          where: {
            type: "ROLLED_OVER",
            taskId: { not: null },
            createdAt: {
              gte: deadlineInstant(addCalendarDays(today, -2), "00:05"),
              lte: now,
            },
          },
          distinct: ["taskId"],
          select: { taskId: true },
        })
      : [];
  const rolledOver = new Set(
    rollovers.flatMap(({ taskId }) => (taskId ? [taskId] : [])),
  );

  const candidates = await transaction.task.findMany({
    where: {
      isPrivate: false,
      OR: [
        receivingRequestsWhere(current),
        {
          AND: [
            visibleTasksWhere(current),
            {
              acceptance: "ACCEPTED",
              status: { in: ["TODO", "IN_PROGRESS", "IN_REVIEW"] },
              OR: [
                { status: "IN_REVIEW", reviewerId: current.id },
                {
                  ownerId: current.id,
                  OR: [
                    { dueDate: { lte: calendarDateToStorage(today) } },
                    { id: { in: [...rolledOver] } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    select,
  });
  return buildDigestContent(candidates, current.id, now, rolledOver);
}
