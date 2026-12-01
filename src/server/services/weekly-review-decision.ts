import { createHash } from "node:crypto";
import type { Prisma, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { taskStatusTransitions } from "../../lib/task-lifecycle";
import { calendarDateToStorage } from "../../lib/time";
import {
  isWeeklyReviewCandidate,
  weeklyReviewPeriod,
} from "../../lib/weekly-review";
import type {
  WeeklyReviewDecision,
  WeeklyReviewMutation,
} from "../../lib/weekly-review-decision";
import { can, type Actor } from "../auth/permissions";
import { applyTaskStatus } from "./task-lifecycle";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  type TaskDatabase,
} from "./task-transaction";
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

async function addHelper(
  transaction: Prisma.TransactionClient,
  task: Task,
  helperId: string,
  now: Date,
): Promise<Task> {
  const helper = await transaction.user.findFirst({
    where: { id: helperId, active: true },
    select: { id: true },
  });
  if (!helper || helper.id === task.ownerId)
    throw new TaskError("INVALID_INPUT");
  const added = await transaction.taskHelper.createMany({
    data: [{ taskId: task.id, userId: helper.id }],
    skipDuplicates: true,
  });
  if (!added.count) return task;
  return transaction.task.update({
    where: { id: task.id },
    data: { updatedAt: now, lastActivityAt: now },
  });
}

/** Use an actor and task read in the same transaction as the decision. */
export async function applyWeeklyReviewDecision(
  transaction: Prisma.TransactionClient,
  current: Actor,
  task: Task,
  decision: WeeklyReviewDecision,
  now: Date,
): Promise<Task> {
  if (
    task.id !== decision.taskId ||
    task.isPrivate ||
    !can(current, "task.read", task)
  )
    throw new TaskError("NOT_FOUND");

  const { weekStart, taskId, decisionId, revision, action, ...input } =
    decision;
  const requestHash = digest([weekStart, taskId, revision, action, input]);
  const id = `weekly-review-decision:${digest([current.id, decisionId])}`;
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

  if (
    !can(current, "review.decide", task) ||
    (action === "HAND_OVER" && !can(current, "task.changeOwner", task))
  )
    throw new TaskError("FORBIDDEN");
  if (
    weekStart !== weeklyReviewPeriod(now).weekStart ||
    task.acceptance !== "ACCEPTED" ||
    !taskStatusTransitions.DROP.from.some((status) => status === task.status) ||
    revision !== weeklyReviewTaskRevision(task) ||
    (action === "ADD_HELPER"
      ? !task.isBlocked
      : !isWeeklyReviewCandidate(task, now))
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
    case "ADD_HELPER":
      updated = await addHelper(transaction, task, decision.helperId, now);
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
      data: {
        weekStart,
        action,
        requestHash,
        ...(decision.action === "ADD_HELPER"
          ? { helperId: decision.helperId }
          : {}),
      },
    },
  });
  return updated;
}

async function finishWeeklyReview(
  transaction: Prisma.TransactionClient,
  current: Actor,
  weekStart: string,
  now: Date,
): Promise<void> {
  if (!can(current, "review.finish")) throw new TaskError("FORBIDDEN");
  const week = calendarDateToStorage(weekStart);
  const review = await transaction.weeklyReview.findUnique({
    where: { weekStart: week },
    select: { completedAt: true },
  });
  if (review?.completedAt) return;
  if (weekStart !== weeklyReviewPeriod(now).weekStart)
    throw new TaskError("CONFLICT");

  await transaction.weeklyReview.createMany({
    data: [
      {
        weekStart: week,
        facilitatorId: current.id,
        startedAt: now,
        completedAt: now,
      },
    ],
    skipDuplicates: true,
  });
  await transaction.weeklyReview.updateMany({
    where: { weekStart: week, completedAt: null },
    data: { completedAt: now },
  });
}

export async function submitWeeklyReviewMutation(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  input: WeeklyReviewMutation,
  clock: Clock,
): Promise<void> {
  const now = taskInstant(clock);
  await taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    if (input.action === "FINISH") {
      await finishWeeklyReview(transaction, current, input.weekStart, now);
      return;
    }
    const task = await visibleTask(transaction, current, input.taskId);
    await applyWeeklyReviewDecision(transaction, current, task, input, now);
  });
}
