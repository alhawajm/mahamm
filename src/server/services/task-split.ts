import ar from "../../../messages/ar.json";
import en from "../../../messages/en.json";
import type { Prisma, Task } from "../../generated/prisma/client";
import { normalizeForMatch } from "../../lib/capture/normalize";
import type { Clock } from "../../lib/clock";
import {
  isTaskOverdueForSplit,
  myDayTaskSplitSchema,
  type TaskSplitInput,
} from "../../lib/task-split";
import { calendarDateToStorage } from "../../lib/time";
import type { Actor } from "../auth/permissions";
import { notify } from "../notify";
import {
  taskDecisionFingerprint,
  taskDecisionRevision,
} from "./task-decision-version";
import { applyTaskStatus } from "./task-lifecycle";
import {
  TaskError,
  appendTaskActivity,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  type TaskDatabase,
} from "./task-transaction";
import { requireTaskReferences } from "./tasks";

const receiptType = "MY_DAY_SPLIT_RECEIPT";

/** The surface checks eligibility and revision before calling this transaction. */
export async function applyTaskSplit(
  transaction: Prisma.TransactionClient,
  current: Actor,
  task: Task,
  input: TaskSplitInput,
  now: Date,
): Promise<Task> {
  if (task.acceptance !== "ACCEPTED") throw new TaskError("CONFLICT");
  const { locale } = await transaction.user.findUniqueOrThrow({
    where: { id: current.id },
    select: { locale: true },
  });
  const { splitReason } = (locale === "ar" ? ar : en).TaskDetail;
  const closed = await applyTaskStatus(
    transaction,
    current,
    task,
    { action: "DROP", reason: splitReason },
    now,
  );
  await requireTaskReferences(transaction, task);
  const followUp = await transaction.task.create({
    data: {
      title: input.title,
      searchText: normalizeForMatch(input.title),
      ownerId: task.ownerId,
      requesterId: task.requesterId,
      creatorId: current.id,
      projectId: task.projectId,
      priority: task.priority,
      isPrivate: task.isPrivate,
      dueDate: calendarDateToStorage(input.dueDate),
      acceptance: "ACCEPTED",
      status: "TODO",
      createdAt: now,
      updatedAt: now,
      lastActivityAt: now,
    },
  });
  await appendTaskActivity(transaction, current, followUp, now, [
    { type: "CREATED", data: {} },
  ]);
  await appendTaskActivity(transaction, current, closed, now, [
    { type: "SPLIT_INTO", data: { followUpTaskId: followUp.id } },
  ]);
  if (!followUp.isPrivate && followUp.ownerId !== current.id)
    await notify(transaction, current, followUp, now, {
      type: "DIRECT_ASSIGNED",
      ownerChange: 0,
    });
  return closed;
}

export async function splitMyDayTask(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  taskId: string,
  input: unknown,
  clock: Clock,
): Promise<Task> {
  const parsed = myDayTaskSplitSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const { decisionId, revision, ...fields } = parsed.data;
  const now = taskInstant(clock);

  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await visibleTask(transaction, current, taskId);
    if (task.ownerId !== current.id) throw new TaskError("FORBIDDEN");

    const id = `my-day-split:${taskDecisionFingerprint([current.id, decisionId])}`;
    const requestHash = taskDecisionFingerprint([task.id, revision, fields]);
    const receipt = await transaction.activity.findUnique({ where: { id } });
    if (receipt) {
      const data = receipt.data;
      if (
        receipt.type !== receiptType ||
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
      taskDecisionRevision(task) !== revision ||
      (task.status === "IN_REVIEW" && task.reviewerId === current.id) ||
      !isTaskOverdueForSplit(task.dueDate, task.dueTime, now)
    )
      throw new TaskError("CONFLICT");

    const closed = await applyTaskSplit(
      transaction,
      current,
      task,
      fields,
      now,
    );
    const recorded = await transaction.activity.createMany({
      data: [
        {
          id,
          type: receiptType,
          taskId: task.id,
          projectId: task.projectId,
          actorId: current.id,
          createdAt: now,
          data: { requestHash },
        },
      ],
      skipDuplicates: true,
    });
    if (!recorded.count) throw new TaskError("CONFLICT");
    return closed;
  });
}
