import type { Clock } from "../../lib/clock";
import { matchesStalePeriod } from "../../lib/stale";
import { taskBlockInputSchema } from "../../lib/task-lifecycle";
import { can, visibleTasksWhere } from "../auth/permissions";
import { verifyPushActionToken } from "../notify/push-action-token";
import { applyTaskBlock, applyTaskStatus } from "./task-lifecycle";
import {
  appendTaskActivity,
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  type TaskDatabase,
} from "./task-transaction";

/** The owner action and the one-use claim commit together. */
export async function applyPushAction(
  database: TaskDatabase,
  token: string,
  secret: string,
  clock: Clock,
  reason?: string,
): Promise<void> {
  const now = taskInstant(clock);
  const claims = verifyPushActionToken(token, secret, now);
  if (!claims) throw new TaskError("FORBIDDEN");
  const block =
    claims.action === "BLOCK"
      ? taskBlockInputSchema.safeParse({ action: "BLOCK", reason })
      : null;
  if (block ? !block.success : reason !== undefined)
    throw new TaskError("INVALID_INPUT");
  const where = {
    id: claims.notificationId,
    taskId: claims.taskId,
    userId: claims.userId,
    type: "STALE_NUDGE",
  };
  await taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, { id: claims.userId });
    if (
      claims.deviceId &&
      !(await transaction.pushSubscription.findFirst({
        where: { id: claims.deviceId, userId: current.id },
        select: { id: true },
      }))
    )
      throw new TaskError("FORBIDDEN");
    const notice = await transaction.notification.findFirst({
      where,
      select: { data: true, pushActionUsedAt: true },
    });
    if (!notice) throw new TaskError("FORBIDDEN");
    if (notice.pushActionUsedAt) throw new TaskError("CONFLICT");
    const task = await visibleTask(transaction, current, claims.taskId);
    if (task.ownerId !== current.id || !can(current, "task.transition", task))
      throw new TaskError("FORBIDDEN");
    if (
      !matchesStalePeriod(task, current.id, notice.data) ||
      task.lastActivityAt.toISOString() !== claims.lastActivityAt
    )
      throw new TaskError("CONFLICT");

    const claim = await transaction.notification.updateMany({
      where: { ...where, pushActionUsedAt: null },
      data: { pushActionUsedAt: now },
    });
    if (!claim.count) throw new TaskError("CONFLICT");
    if (block?.success) {
      await applyTaskBlock(transaction, current, task, block.data, now);
      return;
    }
    if (claims.action === "DONE") {
      await applyTaskStatus(
        transaction,
        current,
        task,
        { action: "COMPLETE" },
        now,
      );
      return;
    }

    const updated = await transaction.task.update({
      where: { id: task.id, AND: [visibleTasksWhere(current)] },
      data: { updatedAt: now, lastActivityAt: now },
    });
    await appendTaskActivity(transaction, current, updated, now, [
      {
        type: "UPDATED",
        data: { fields: ["lastActivityAt"], source: "STALE_NUDGE" },
      },
    ]);
  });
}
