import type { Prisma, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  LifecycleError,
  planBlockChange,
  planStatusChange,
  taskBlockInputSchema,
  taskStatusInputSchema,
  type LifecyclePlan,
  type TaskStatusInput,
} from "../../lib/task-lifecycle";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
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
  const permission =
    input.action === "APPROVE" || input.action === "RETURN"
      ? "task.review"
      : input.action === "DROP" && task.acceptance !== "ACCEPTED"
        ? "task.cancel"
        : "task.transition";
  if (!can(actor, permission, task)) throw new TaskError("FORBIDDEN");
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
    where: {
      AND: [
        visibleTasksWhere(actor),
        {
          ownerId: task.ownerId,
          acceptance: "ACCEPTED",
          status: "IN_PROGRESS",
        },
      ],
    },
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

async function savePlan(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: Task,
  plan: LifecyclePlan,
  now: Date,
  comment?: string,
): Promise<Task> {
  const updated = await transaction.task.update({
    where: { id: task.id, AND: [visibleTasksWhere(actor)] },
    data: { ...plan.data, updatedAt: now, lastActivityAt: now },
  });
  const events = [...plan.events];
  if (comment !== undefined) {
    const entry = await transaction.comment.create({
      data: {
        taskId: task.id,
        authorId: actor.id,
        body: comment,
        createdAt: now,
      },
      select: { id: true },
    });
    events.push({ type: "COMMENTED", data: { commentId: entry.id } });
  }
  await appendTaskActivity(transaction, actor, updated, now, events);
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
  if (command.action === "START" && !command.startAnyway)
    await checkWip(transaction, current, task);
  return savePlan(
    transaction,
    current,
    task,
    plan,
    now,
    command.action === "RETURN" ? command.comment : undefined,
  );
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
    if (!can(current, "task.transition", task))
      throw new TaskError("FORBIDDEN");
    const plan = policy(() => planBlockChange(task, parsed.data, now));
    if (parsed.data.action === "BLOCK") {
      const mentionIds = await taskMentionRecipients(
        transaction,
        current,
        task,
        parsed.data.mentionIds,
      );
      if (mentionIds.length) {
        for (const event of plan.events)
          if (event.type === "BLOCKED")
            event.data = { ...event.data, mentionIds };
      }
    }
    return savePlan(transaction, current, task, plan, now);
  });
}
