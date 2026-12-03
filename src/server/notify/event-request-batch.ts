import type { Prisma } from "../../generated/prisma/client";
import { eventRequestBatchNotificationType } from "../../lib/notification-summary";
import { can, type Actor } from "../auth/permissions";

function pendingBatchTasks(userId: string) {
  return {
    ownerId: userId,
    acceptance: "PENDING",
    status: "TODO",
    isPrivate: false,
  } as const satisfies Prisma.TaskWhereInput;
}

export function visibleEventRequestBatch(
  userId: string,
): Prisma.NotificationWhereInput {
  return {
    type: eventRequestBatchNotificationType,
    dedupeKey: { startsWith: "req:" },
    userId,
    taskId: null,
    projectId: null,
    actorId: { not: null },
    NOT: { actorId: userId },
    eventRequestBatch: { is: { tasks: { some: pendingBatchTasks(userId) } } },
  };
}

/** Call after inserting the pending requests in the template application transaction. */
export async function notifyEventRequestBatch(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  { batchId, userId }: { batchId: string; userId: string },
  now: Date,
) {
  if (userId === actor.id || !can(actor, "task.create")) return;
  const task = await transaction.task.findFirst({
    where: {
      ...pendingBatchTasks(userId),
      eventRequestBatchId: batchId,
      requesterId: actor.id,
      owner: { active: true },
    },
    select: {
      owner: {
        select: {
          pushSubscriptions: {
            where: { createdAt: { lte: now } },
            select: { id: true },
            take: 1,
          },
        },
      },
    },
  });
  if (!task) return;
  await transaction.notification.createMany({
    data: {
      type: eventRequestBatchNotificationType,
      userId,
      actorId: actor.id,
      eventRequestBatchId: batchId,
      dedupeKey: `req:${batchId}:${userId}`,
      createdAt: now,
      batchPushHeldAt: task.owner.pushSubscriptions.length ? now : null,
    },
    skipDuplicates: true,
  });
}
