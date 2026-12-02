import type { Prisma, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  LifecycleError,
  planBlockChange,
  planStatusChange,
  taskBlockInputSchema,
  taskStatusInputSchema,
  taskStatusPermission,
  type LifecyclePlan,
  type TaskBlockInput,
  type TaskStatusInput,
  type TaskWipOptions,
} from "../../lib/task-lifecycle";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  notify,
  taskActivitySequence,
  type TaskNotificationEvent,
} from "../notify";
import { taskMentionRecipients } from "./task-mentions";
import {
  TaskError,
  appendTaskActivity,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  type TaskDatabase,
} from "./task-transaction";

function authorizeStatus(actor: Actor, task: Task, input: TaskStatusInput) {
  if (!can(actor, taskStatusPermission(input.action, task.acceptance), task))
    throw new TaskError("FORBIDDEN");
}

async function reviewer(
  transaction: Prisma.TransactionClient,
  task: Task,
  input: TaskStatusInput,
): Promise<string | undefined> {
  if (input.action !== "SEND_FOR_REVIEW") return undefined;
  const id =
    input.reviewerId ??
    (task.requesterId !== task.ownerId ? task.requesterId : undefined);
  if (!id) throw new TaskError("INVALID_INPUT");
  const person = await transaction.user.findFirst({
    where: { id, active: true },
    select: { id: true, role: true, active: true },
  });
  if (!person || !can(person, "task.read", task))
    throw new TaskError("INVALID_INPUT");
  return person.id;
}

function inProgressWhere(actor: Actor, ownerId: string): Prisma.TaskWhereInput {
  return {
    AND: [
      visibleTasksWhere(actor),
      { ownerId, acceptance: "ACCEPTED", status: "IN_PROGRESS" },
    ],
  };
}

async function checkWip(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
) {
  const setting = await transaction.setting.findUnique({
    where: { key: "wip.softLimit" },
    select: { value: true },
  });
  const limit = setting?.value ?? 3;
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 0)
    throw new TaskError("UNAVAILABLE");
  const count = await transaction.task.count({
    where: inProgressWhere(actor, task.ownerId),
  });
  // A machine confirmation code reveals no private or per-person numeric data.
  if (count >= limit) throw new TaskError("WIP_LIMIT");
}

function policy(work: () => LifecyclePlan): LifecyclePlan {
  try {
    return work();
  } catch (error) {
    if (error instanceof LifecycleError) throw new TaskError(error.code);
    throw error;
  }
}

type LifecycleCommand =
  | TaskStatusInput
  | { action: "BLOCK"; mentionIds: readonly string[] }
  | { action: "UNBLOCK" };
type PersistedLifecycleCommand =
  | Exclude<LifecycleCommand, { action: "RETURN" }>
  | { action: "RETURN"; commentId: string };

async function lifecycleNotices(
  transaction: Prisma.TransactionClient,
  task: Task,
  plan: LifecyclePlan,
  command: PersistedLifecycleCommand,
): Promise<TaskNotificationEvent[]> {
  const notices: TaskNotificationEvent[] = [];
  if (command.action === "BLOCK") {
    const blockCycle = await taskActivitySequence(
      transaction,
      task.id,
      "BLOCKED",
    );
    notices.push({
      type: "BLOCKED",
      blockCycle,
      mentionIds: command.mentionIds,
    });
  } else if (plan.events.some(({ type }) => type === "UNBLOCKED")) {
    const blockCycle = await taskActivitySequence(
      transaction,
      task.id,
      "BLOCKED",
    );
    notices.push({ type: "UNBLOCKED", blockCycle });
  }
  if (
    command.action === "SEND_FOR_REVIEW" ||
    command.action === "RETURN" ||
    command.action === "APPROVE" ||
    command.action === "COMPLETE"
  ) {
    const statusChange = await taskActivitySequence(
      transaction,
      task.id,
      "STATUS_CHANGED",
    );
    if (command.action === "SEND_FOR_REVIEW")
      notices.push({ type: "REVIEW_REQUESTED", statusChange });
    if (command.action === "RETURN")
      notices.push({
        type: "REVIEW_RESULT",
        action: "RETURN",
        commentId: command.commentId,
        statusChange,
      });
    if (command.action === "APPROVE")
      notices.push({ type: "REVIEW_RESULT", action: "APPROVE", statusChange });
    if (task.status === "DONE")
      notices.push({ type: "TASK_DONE", statusChange });
  }
  return notices;
}

async function savePlan(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
  plan: LifecyclePlan,
  now: Date,
  command: LifecycleCommand,
): Promise<Task> {
  const updated = await transaction.task.update({
    where: { id: task.id, AND: [visibleTasksWhere(actor)] },
    data: { ...plan.data, updatedAt: now, lastActivityAt: now },
  });
  const events = [...plan.events];
  let persistedCommand: PersistedLifecycleCommand;
  if (command.action === "RETURN") {
    const entry = await transaction.comment.create({
      data: {
        taskId: task.id,
        authorId: actor.id,
        body: command.comment,
        createdAt: now,
      },
      select: { id: true },
    });
    persistedCommand = { action: "RETURN", commentId: entry.id };
    events.push({ type: "COMMENTED", data: { commentId: entry.id } });
  } else persistedCommand = command;
  await appendTaskActivity(transaction, actor, updated, now, events);
  if (!updated.isPrivate) {
    const notices = await lifecycleNotices(
      transaction,
      updated,
      plan,
      persistedCommand,
    );
    await notify(transaction, actor, updated, now, ...notices);
  }
  return updated;
}

export async function changeTaskStatus(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<Task> {
  const parsed = taskStatusInputSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await visibleTask(transaction, current, id);
    return applyTaskStatus(transaction, current, task, parsed.data, now);
  });
}

export async function getTaskWipOptions(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  clock: Clock,
): Promise<TaskWipOptions> {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await visibleTask(transaction, current, id);
    const start = { action: "START", startAnyway: false } as const;
    authorizeStatus(current, task, start);
    policy(() => planStatusChange(task, start, now));

    const candidates = await transaction.task.findMany({
      where: {
        AND: [
          inProgressWhere(current, task.ownerId),
          { dueDate: { not: null } },
        ],
      },
      select: {
        id: true,
        title: true,
        ownerId: true,
        requesterId: true,
        creatorId: true,
        isPrivate: true,
      },
      orderBy: [
        { startedAt: { sort: "asc", nulls: "last" } },
        { updatedAt: "asc" },
        { id: "asc" },
      ],
    });
    return {
      pauseOptions: candidates.flatMap((candidate) =>
        can(current, "task.transition", candidate)
          ? [{ id: candidate.id, title: candidate.title }]
          : [],
      ),
    };
  });
}

/** Run the ordinary lifecycle command inside a transaction owned by the caller. */
export async function applyTaskStatus(
  transaction: Prisma.TransactionClient,
  current: Actor,
  task: Task,
  command: TaskStatusInput,
  now: Date,
): Promise<Task> {
  authorizeStatus(current, task, command);
  const selectedReviewer = await reviewer(transaction, task, command);
  const plan = policy(() =>
    planStatusChange(task, command, now, selectedReviewer),
  );
  if (command.action === "START") {
    if (command.pauseTaskId) {
      if (command.pauseTaskId === task.id) throw new TaskError("INVALID_INPUT");
      const selected = await transaction.task.findFirst({
        where: {
          AND: [
            inProgressWhere(current, task.ownerId),
            { id: command.pauseTaskId },
          ],
        },
      });
      if (!selected || !can(current, "task.transition", selected))
        throw new TaskError("CONFLICT");
      const pause = { action: "PAUSE" } as const;
      const pausePlan = policy(() => planStatusChange(selected, pause, now));
      await savePlan(transaction, current, selected, pausePlan, now, pause);
    } else if (!command.startAnyway) {
      await checkWip(transaction, current, task);
    }
  }
  return savePlan(transaction, current, task, plan, now, command);
}

export async function changeTaskBlock(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<Task> {
  const parsed = taskBlockInputSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await visibleTask(transaction, current, id);
    return applyTaskBlock(transaction, current, task, parsed.data, now);
  });
}

/** Apply the same block lifecycle when the caller also needs to commit a claim. */
export async function applyTaskBlock(
  transaction: Prisma.TransactionClient,
  current: Actor,
  task: Task,
  command: TaskBlockInput,
  now: Date,
): Promise<Task> {
  if (!can(current, "task.transition", task)) throw new TaskError("FORBIDDEN");
  const plan = policy(() => planBlockChange(task, command, now));
  if (command.action === "UNBLOCK")
    return savePlan(transaction, current, task, plan, now, command);
  const mentionIds = await taskMentionRecipients(
    transaction,
    current,
    task,
    command.mentionIds,
  );
  if (mentionIds.length) {
    for (const event of plan.events)
      if (event.type === "BLOCKED") event.data = { ...event.data, mentionIds };
  }
  return savePlan(transaction, current, task, plan, now, {
    action: "BLOCK",
    mentionIds,
  });
}
