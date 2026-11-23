import type { Prisma, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { inboxActionSchema, type InboxAction } from "../../lib/inbox";
import { planStatusChange } from "../../lib/task-lifecycle";
import { calendarDateToStorage } from "../../lib/time";
import {
  can,
  visibleTasksWhere,
  type Actor,
  type TaskResource,
} from "../auth/permissions";
import { notify } from "../notify";
import {
  TaskError,
  appendTaskActivity,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  type TaskActivityEvent,
  type TaskDatabase,
} from "./task-transaction";

type MergeTarget = TaskResource & Pick<Task, "acceptance" | "status">;

/** Shared audit discriminator; comment bodies never enter event metadata. */
export function isInboxEvent(
  data: Prisma.JsonValue,
  action: string,
  requestCycle?: number,
): boolean {
  return (
    data !== null &&
    typeof data === "object" &&
    !Array.isArray(data) &&
    data.action === action &&
    (requestCycle === undefined || data.requestCycle === requestCycle)
  );
}

/** Use the same target policy for discovery and mutation; privacy is absolute. */
export function canMergeInto(actor: Actor, target: MergeTarget): boolean {
  return (
    !target.isPrivate &&
    target.acceptance === "ACCEPTED" &&
    ["TODO", "IN_PROGRESS", "IN_REVIEW"].includes(target.status) &&
    can(actor, "task.read", target)
  );
}

function authorize(actor: Actor, task: Task, command: InboxAction) {
  if (command.action === "DROP") {
    if (!can(actor, "task.cancel", task)) throw new TaskError("FORBIDDEN");
    if (
      task.status !== "TODO" ||
      !["PENDING", "DECLINED"].includes(task.acceptance)
    )
      throw new TaskError("CONFLICT");
    return;
  }
  const managing = ["REPLY", "REASSIGN", "TAKE"].includes(command.action);
  if (!can(actor, managing ? "task.manageRequest" : "task.answerRequest", task))
    throw new TaskError("FORBIDDEN");
  const acceptance =
    command.action === "REASSIGN" || command.action === "TAKE"
      ? "DECLINED"
      : "PENDING";
  if (task.status !== "TODO" || task.acceptance !== acceptance)
    throw new TaskError("CONFLICT");
}

async function save(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
  data: Prisma.TaskUncheckedUpdateInput,
  events: readonly TaskActivityEvent[],
  now: Date,
) {
  const updated = await transaction.task.update({
    where: { id: task.id, AND: [visibleTasksWhere(actor)] },
    data: { ...data, updatedAt: now, lastActivityAt: now },
  });
  await appendTaskActivity(transaction, actor, updated, now, events);
  return updated;
}

function requestAssignmentCycle(
  transaction: Prisma.TransactionClient,
  taskId: string,
): Promise<number> {
  return transaction.activity.count({
    where: {
      taskId,
      type: "OWNER_CHANGED",
      data: { path: ["action"], equals: "REASSIGN" },
    },
  });
}

async function comment(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
  command: Extract<InboxAction, { action: "ASK" | "REPLY" }>,
  now: Date,
) {
  const requestCycle = await requestAssignmentCycle(transaction, task.id);
  if (
    command.action === "REPLY" &&
    !(await transaction.activity.findFirst({
      where: {
        taskId: task.id,
        actorId: task.ownerId,
        type: "COMMENTED",
        AND: [
          { data: { path: ["action"], equals: "ASK" } },
          { data: { path: ["requestCycle"], equals: requestCycle } },
        ],
      },
      select: { id: true },
    }))
  )
    throw new TaskError("CONFLICT");
  const entry = await transaction.comment.create({
    data: {
      taskId: task.id,
      authorId: actor.id,
      body: command.body,
      createdAt: now,
    },
    select: { id: true },
  });
  const updated = await save(
    transaction,
    actor,
    task,
    {},
    [
      {
        type: "COMMENTED",
        data: { commentId: entry.id, action: command.action, requestCycle },
      },
    ],
    now,
  );
  if (command.action === "ASK")
    await notify(transaction, actor, updated, now, {
      type: "REQUEST_ANSWERED",
      action: "ASK",
      requestCycle,
      commentId: entry.id,
    });
  return updated;
}

async function merge(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
  targetId: string,
  now: Date,
) {
  if (targetId === task.id) throw new TaskError("INVALID_INPUT");
  const target = await visibleTask(transaction, actor, targetId);
  if (!canMergeInto(actor, target)) throw new TaskError("FORBIDDEN");
  await transaction.taskHelper.upsert({
    where: {
      taskId_userId: { taskId: target.id, userId: task.requesterId },
    },
    create: { taskId: target.id, userId: task.requesterId },
    update: {},
  });
  await save(
    transaction,
    actor,
    target,
    {},
    [
      {
        type: "UPDATED",
        data: {
          fields: ["helpers"],
          helperId: task.requesterId,
          mergedRequestId: task.id,
        },
      },
    ],
    now,
  );
  const dropped = planStatusChange(
    task,
    { action: "DROP", reason: "MERGED" },
    now,
  );
  return save(
    transaction,
    actor,
    task,
    { ...dropped.data, duplicateOfId: target.id },
    [
      ...dropped.events,
      {
        type: "MERGED",
        data: { targetId: target.id, requesterId: task.requesterId },
      },
    ],
    now,
  );
}

/** Inbox commands commit resource changes, comments and audit together. */
export async function applyInboxAction(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<Task> {
  const parsed = inboxActionSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const command = parsed.data;
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await visibleTask(transaction, current, id);
    authorize(current, task, command);
    switch (command.action) {
      case "DROP": {
        const plan = planStatusChange(task, command, now);
        return save(transaction, current, task, plan.data, plan.events, now);
      }
      case "ACCEPT": {
        const updated = await save(
          transaction,
          current,
          task,
          {
            acceptance: "ACCEPTED",
            dueDate: calendarDateToStorage(command.dueDate),
            declineReason: null,
            declineNote: null,
          },
          [
            {
              type: "ACCEPTED",
              data: {
                action: command.action,
                dueDate: command.dueDate,
                dueTime: task.dueTime,
              },
            },
          ],
          now,
        );
        await notify(transaction, current, updated, now, {
          type: "REQUEST_ANSWERED",
          action: "ACCEPT",
          requestCycle: await requestAssignmentCycle(transaction, task.id),
          dueDate: command.dueDate,
        });
        return updated;
      }
      case "DECLINE": {
        const updated = await save(
          transaction,
          current,
          task,
          {
            acceptance: "DECLINED",
            declineReason: command.reason,
            declineNote: command.note ?? null,
          },
          [
            {
              type: "DECLINED",
              data: { reason: command.reason, note: command.note ?? null },
            },
          ],
          now,
        );
        await notify(transaction, current, updated, now, {
          type: "REQUEST_ANSWERED",
          action: "DECLINE",
          requestCycle: await requestAssignmentCycle(transaction, task.id),
          declineReason: command.reason,
        });
        return updated;
      }
      case "ASK":
      case "REPLY":
        return comment(transaction, current, task, command, now);
      case "MERGE": {
        const updated = await merge(
          transaction,
          current,
          task,
          command.targetId,
          now,
        );
        await notify(transaction, current, updated, now, {
          type: "REQUEST_ANSWERED",
          action: "MERGE",
          requestCycle: await requestAssignmentCycle(transaction, task.id),
        });
        return updated;
      }
      case "REASSIGN": {
        if (
          command.ownerId === task.ownerId ||
          command.ownerId === task.requesterId
        )
          throw new TaskError("INVALID_INPUT");
        const nextOwner = await transaction.user.findFirst({
          where: { id: command.ownerId, active: true },
          select: { id: true },
        });
        if (!nextOwner) throw new TaskError("INVALID_INPUT");
        if (task.isPrivate) throw new TaskError("FORBIDDEN");
        const updated = await save(
          transaction,
          current,
          task,
          {
            ownerId: nextOwner.id,
            acceptance: "PENDING",
            declineReason: null,
            declineNote: null,
          },
          [
            {
              type: "OWNER_CHANGED",
              data: {
                from: task.ownerId,
                to: nextOwner.id,
                action: command.action,
              },
            },
          ],
          now,
        );
        await notify(transaction, current, updated, now, {
          type: "REQUEST_RECEIVED",
          requestCycle: await requestAssignmentCycle(transaction, task.id),
        });
        return updated;
      }
      case "TAKE":
        return save(
          transaction,
          current,
          task,
          {
            ownerId: task.requesterId,
            acceptance: "ACCEPTED",
            dueDate: calendarDateToStorage(command.dueDate),
            declineReason: null,
            declineNote: null,
          },
          [
            {
              type: "OWNER_CHANGED",
              data: {
                from: task.ownerId,
                to: task.requesterId,
                action: command.action,
              },
            },
            {
              type: "ACCEPTED",
              data: {
                action: command.action,
                dueDate: command.dueDate,
                dueTime: task.dueTime,
              },
            },
          ],
          now,
        );
    }
  });
}
