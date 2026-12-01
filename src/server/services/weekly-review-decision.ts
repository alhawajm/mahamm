import { createHash } from "node:crypto";
import type { Prisma, Task } from "../../generated/prisma/client";
import { taskStatusTransitions } from "../../lib/task-lifecycle";
import { weeklyReviewPeriod } from "../../lib/weekly-review";
import type { WeeklyReviewDecision } from "../../lib/weekly-review-decision";
import { can, type Actor } from "../auth/permissions";
import { applyTaskStatus } from "./task-lifecycle";
import { TaskError } from "./task-transaction";
import { applyTaskPatch } from "./tasks";

const activityType = "DECIDED_IN_REVIEW";
type ReviewVersion = Pick<
  Task,
  | "updatedAt"
  | "status"
  | "acceptance"
  | "ownerId"
  | "isPrivate"
  | "dueDate"
  | "dueTime"
  | "rolloverCount"
  | "isBlocked"
>;

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function weeklyReviewTaskRevision(task: ReviewVersion): string {
  return digest([
    task.updatedAt,
    task.status,
    task.acceptance,
    task.ownerId,
    task.isPrivate,
    task.dueDate,
    task.dueTime,
    task.rolloverCount,
    task.isBlocked,
  ]);
}

/** Load the actor, task and eligibility in this transaction. Retries carry the submitted week. */
export async function applyWeeklyReviewDecision(
  transaction: Prisma.TransactionClient,
  current: Actor,
  task: Task,
  decision: WeeklyReviewDecision,
  context: { weekStart: string; now: Date; eligible: boolean },
): Promise<Task> {
  if (
    task.id !== decision.taskId ||
    task.isPrivate ||
    !can(current, "task.read", task)
  )
    throw new TaskError("NOT_FOUND");

  const { weekStart, now, eligible } = context;
  const value =
    decision.action === "NEW_DATE"
      ? decision.dueDate
      : decision.action === "HAND_OVER"
        ? decision.ownerId
        : decision.reason;
  const requestHash = digest([
    weekStart,
    task.id,
    decision.revision,
    decision.action,
    value,
  ]);
  const id = `weekly-review-decision:${digest([current.id, decision.decisionId])}`;
  const receipt = await transaction.activity.findUnique({ where: { id } });
  if (receipt) {
    const data = receipt.data;
    if (
      receipt.type !== activityType ||
      receipt.taskId !== task.id ||
      receipt.actorId !== current.id ||
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      data.requestHash !== requestHash
    )
      throw new TaskError("CONFLICT");
    return task;
  }

  if (!can(current, "review.decide", task)) throw new TaskError("FORBIDDEN");
  if (
    !eligible ||
    weekStart !== weeklyReviewPeriod(now).weekStart ||
    task.acceptance !== "ACCEPTED" ||
    !task.dueDate ||
    !taskStatusTransitions.DROP.from.some((status) => status === task.status) ||
    decision.revision !== weeklyReviewTaskRevision(task)
  )
    throw new TaskError("CONFLICT");

  let updated: Task;
  switch (decision.action) {
    case "NEW_DATE":
      updated = await applyTaskPatch(
        transaction,
        current,
        task,
        { dueDate: decision.dueDate },
        now,
      );
      break;
    case "HAND_OVER":
      updated = await applyTaskPatch(
        transaction,
        current,
        task,
        { ownerId: decision.ownerId },
        now,
      );
      break;
    case "DROP":
      updated = await applyTaskStatus(
        transaction,
        current,
        task,
        { action: "DROP", reason: decision.reason },
        now,
      );
      break;
  }
  if (updated === task) return task;

  await transaction.activity.create({
    data: {
      id,
      type: activityType,
      taskId: updated.id,
      projectId: updated.projectId,
      actorId: current.id,
      createdAt: now,
      data: { weekStart, action: decision.action, requestHash },
    },
  });
  return updated;
}
