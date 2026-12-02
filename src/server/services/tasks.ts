import { createHash, randomUUID } from "node:crypto";
import type { Prisma, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { captureReplaySchema } from "../../lib/capture-replay";
import { normalizeForMatch } from "../../lib/capture/normalize";
import {
  taskCreateInputSchema,
  taskUpdateInputSchema,
  type TaskUpdateInput,
} from "../../lib/tasks";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  endOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { notify, taskActivitySequence } from "../notify";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  visibleTask,
  appendTaskActivity as audit,
  type TaskActivityEvent as Event,
  type TaskDatabase,
} from "./task-transaction";

export {
  TaskError,
  type TaskErrorCode,
  type TaskDatabase,
} from "./task-transaction";

export async function requireTaskReferences(
  transaction: Prisma.TransactionClient,
  input: Pick<TaskUpdateInput, "ownerId" | "requesterId" | "projectId">,
  previous?: Task,
) {
  const people = new Set(
    (["ownerId", "requesterId"] as const).flatMap((key) =>
      input[key] !== undefined && input[key] !== previous?.[key]
        ? [input[key]]
        : [],
    ),
  );
  if (
    people.size &&
    (await transaction.user.count({
      where: { id: { in: [...people] }, active: true },
    })) !== people.size
  )
    throw new TaskError("INVALID_INPUT");
  if (
    input.projectId &&
    input.projectId !== previous?.projectId &&
    !(await transaction.project.findFirst({
      where: { id: input.projectId, status: "ACTIVE" },
      select: { id: true },
    }))
  )
    throw new TaskError("INVALID_INPUT");
}

function requireDate(task: Pick<Task, "acceptance" | "dueDate" | "dueTime">) {
  if (
    (!task.dueDate && task.acceptance === "ACCEPTED") ||
    (!task.dueDate && task.dueTime)
  )
    throw new TaskError("INVALID_INPUT");
}

export async function createTask(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  input: unknown,
  clock: Clock,
  replay?: unknown,
): Promise<Task> {
  const parsed = taskCreateInputSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const capture =
    replay === undefined ? undefined : captureReplaySchema.safeParse(replay);
  if (capture && !capture.success) throw new TaskError("INVALID_INPUT");
  const replayData = capture?.data;
  const capturedAt = replayData ? new Date(replayData.capturedAt) : undefined;
  const requestHash = createHash("sha256")
    .update(JSON.stringify(parsed.data))
    .digest("hex");
  const taskId = replayData ? randomUUID() : undefined;
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    if (replayData && replayData.actorId !== current.id)
      throw new TaskError("FORBIDDEN");
    if (replayData && capturedAt && taskId) {
      const where = { actorId_id: { actorId: current.id, id: replayData.id } };
      async function readReceipt(): Promise<Task | null> {
        const receipt = await transaction.captureReceipt.findUnique({ where });
        if (!receipt) return null;
        if (
          receipt.requestHash !== requestHash ||
          receipt.capturedAt.getTime() !== capturedAt?.getTime()
        )
          throw new TaskError("CONFLICT");
        return visibleTask(transaction, current, receipt.taskId);
      }
      const existing = await readReceipt();
      if (existing) return existing;
      // The unique claim fences concurrent replays; all effects share this transaction.
      const claim = await transaction.captureReceipt.createMany({
        data: {
          actorId: current.id,
          id: replayData.id,
          taskId,
          requestHash,
          capturedAt,
          receivedAt: now,
        },
        skipDuplicates: true,
      });
      if (!claim.count) {
        const winner = await readReceipt();
        if (!winner) throw new TaskError("CONFLICT");
        return winner;
      }
    }
    const values = parsed.data;
    const ownerId = values.ownerId ?? current.id;
    const requesterId = values.requesterId ?? current.id;
    if (
      !can(current, "task.create", {
        id: "new-task",
        creatorId: current.id,
        requesterId,
        ownerId,
        isPrivate: values.isPrivate,
      })
    )
      throw new TaskError("FORBIDDEN");
    if (
      values.assignDirectly &&
      !can(current, "task.changeOwner", {
        id: "new-task",
        creatorId: current.id,
        requesterId,
        ownerId,
        isPrivate: values.isPrivate,
      })
    )
      throw new TaskError("FORBIDDEN");
    if (values.assignDirectly && !values.dueDate)
      throw new TaskError("INVALID_INPUT");
    const acceptance =
      ownerId === current.id || values.assignDirectly ? "ACCEPTED" : "PENDING";
    const due =
      values.dueDate ??
      (ownerId === current.id ? endOfWorkWeek(todayInBusinessTz(now)) : null);
    const dueDate = due ? calendarDateToStorage(due) : null;
    const dueTime = values.dueTime ?? null;
    requireDate({ acceptance, dueDate, dueTime });
    await requireTaskReferences(transaction, {
      ownerId,
      requesterId,
      projectId: values.projectId,
    });
    const task = await transaction.task.create({
      data: {
        ...(taskId ? { id: taskId } : {}),
        title: values.title,
        description: values.description ?? null,
        searchText: normalizeForMatch(
          `${values.title} ${values.description ?? ""}`.trim(),
        ),
        projectId: values.projectId ?? null,
        ownerId,
        requesterId,
        creatorId: current.id,
        acceptance,
        dueDate,
        dueTime,
        priority: values.priority,
        isPrivate: values.isPrivate,
        ...(values.checklist?.length
          ? {
              checklist: {
                create: values.checklist.map((text, index) => ({
                  text,
                  // Stable initial ordering preserves the captured checklist order.
                  sortKey: `a0${String(index).padStart(10, "0")}V`,
                })),
              },
            }
          : {}),
        createdAt: now,
        updatedAt: now,
        lastActivityAt: now,
      },
    });
    await audit(transaction, current, task, now, [
      { type: "CREATED", data: {} },
    ]);
    if (acceptance === "PENDING")
      await notify(transaction, current, task, now, {
        type: "REQUEST_RECEIVED",
        requestCycle: 0,
      });
    else if (ownerId !== current.id)
      await notify(transaction, current, task, now, {
        type: "DIRECT_ASSIGNED",
        ownerChange: 0,
      });
    else if (requesterId !== current.id && due)
      await notify(transaction, current, task, now, {
        type: "VERBAL_REQUEST_RECEIPT",
        dueDate: due,
      });
    return task;
  });
}

export async function getTask(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
): Promise<Task> {
  return taskTransaction(database, async (transaction) =>
    visibleTask(transaction, await taskActor(transaction, actor), id),
  );
}

export async function updateTask(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<Task> {
  const parsed = taskUpdateInputSchema.safeParse(input);
  if (!parsed.success) throw new TaskError("INVALID_INPUT");
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await visibleTask(transaction, current, id);
    return applyTaskPatch(transaction, current, task, parsed.data, now);
  });
}

/** Apply a validated patch to a task read in the caller's transaction. */
export async function applyTaskPatch(
  transaction: Prisma.TransactionClient,
  current: Actor,
  task: Task,
  patch: TaskUpdateInput,
  now: Date,
): Promise<Task> {
  if (!can(current, "task.edit", task)) throw new TaskError("FORBIDDEN");
  if (
    patch.ownerId !== undefined &&
    patch.ownerId !== task.ownerId &&
    !can(current, "task.changeOwner", task)
  )
    throw new TaskError("FORBIDDEN");
  if (
    patch.isPrivate !== undefined &&
    patch.isPrivate !== task.isPrivate &&
    (!can(current, "task.changePrivacy", task) ||
      (patch.isPrivate && (patch.ownerId ?? task.ownerId) !== current.id))
  )
    throw new TaskError("FORBIDDEN");
  await requireTaskReferences(transaction, patch, task);
  const dueDate =
    patch.dueDate === undefined
      ? task.dueDate
      : patch.dueDate === null
        ? null
        : calendarDateToStorage(patch.dueDate);
  const next = { ...task, ...patch, dueDate };
  requireDate(next);
  const fields = (Object.keys(patch) as (keyof TaskUpdateInput)[]).filter(
    (key) =>
      key === "dueDate"
        ? (task.dueDate ? calendarDateFromStorage(task.dueDate) : null) !==
          patch.dueDate
        : patch[key] !== task[key],
  );
  if (!fields.length) return task;
  const ownerChanged = fields.includes("ownerId");
  const clearedPlannedDate =
    ownerChanged && task.plannedDate
      ? calendarDateFromStorage(task.plannedDate)
      : null;
  const events: Event[] = [];
  if (fields.includes("dueDate") || fields.includes("dueTime"))
    events.push({
      type: "DUE_CHANGED",
      data: {
        from: task.dueDate ? calendarDateFromStorage(task.dueDate) : null,
        to: dueDate ? calendarDateFromStorage(dueDate) : null,
        fromTime: task.dueTime,
        toTime: next.dueTime,
      },
    });
  if (ownerChanged)
    events.push({
      type: "OWNER_CHANGED",
      data: {
        from: task.ownerId,
        to: next.ownerId,
        ...(clearedPlannedDate ? { clearedPlannedDate } : {}),
      },
    });
  if (fields.includes("isPrivate"))
    events.push({
      type: "PRIVACY_CHANGED",
      data: { from: task.isPrivate, to: next.isPrivate },
    });
  const ordinary = fields.filter(
    (field) => !["dueDate", "dueTime", "ownerId", "isPrivate"].includes(field),
  );
  if (ordinary.length)
    events.push({ type: "UPDATED", data: { fields: ordinary } });
  const updated = await transaction.task.update({
    where: { id: task.id, AND: [visibleTasksWhere(current)] },
    data: {
      ...patch,
      dueDate,
      ...(clearedPlannedDate ? { plannedDate: null } : {}),
      searchText: normalizeForMatch(
        `${next.title} ${next.description ?? ""}`.trim(),
      ),
      updatedAt: now,
      lastActivityAt: now,
    },
  });
  if (updated.recurrenceId && updated.isPrivate && !task.isPrivate) {
    // Hiding the source must also protect copies that have yet to be created.
    await transaction.recurrence.updateMany({
      where: { id: updated.recurrenceId, sourceTaskId: task.id },
      data: { isPrivate: true },
    });
  }
  await audit(transaction, current, updated, now, events);
  if (
    ownerChanged &&
    updated.acceptance === "ACCEPTED" &&
    updated.ownerId !== current.id
  )
    await notify(transaction, current, updated, now, {
      type: "DIRECT_ASSIGNED",
      ownerChange: await taskActivitySequence(
        transaction,
        updated.id,
        "OWNER_CHANGED",
      ),
    });
  return updated;
}

/** Undefined means the configured window is invalid; detail leaves Delete unavailable. */
export async function creatorDeleteWindowOpen(
  transaction: Prisma.TransactionClient,
  task: Pick<Task, "createdAt">,
  now: Date,
): Promise<boolean | undefined> {
  const setting = await transaction.setting.findUnique({
    where: { key: "delete.creatorWindowMinutes" },
    select: { value: true },
  });
  const minutes = setting?.value ?? 10;
  if (
    typeof minutes !== "number" ||
    minutes < 0 ||
    !Number.isSafeInteger(minutes * 60_000)
  )
    return undefined;
  const age = now.getTime() - task.createdAt.getTime();
  return age >= 0 && age < minutes * 60_000;
}

export async function deleteTask(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  clock: Clock,
): Promise<{ id: string }> {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await visibleTask(transaction, current, id);
    if (!can(current, "task.delete", task)) throw new TaskError("FORBIDDEN");
    const windowOpen = await creatorDeleteWindowOpen(transaction, task, now);
    if (windowOpen === undefined) throw new TaskError("UNAVAILABLE");
    if (!windowOpen) throw new TaskError("FORBIDDEN");
    await transaction.task.delete({
      where: { id: task.id, AND: [visibleTasksWhere(current)] },
    });
    if (task.recurrenceId) {
      // A schedule created from Task Detail needs a remaining task to manage it.
      await transaction.recurrence.updateMany({
        where: {
          id: task.recurrenceId,
          active: true,
          sourceTaskId: { not: null },
          tasks: { none: {} },
        },
        data: { active: false },
      });
    }
    await audit(transaction, current, task, now, [
      { type: "DELETED", data: {} },
    ]);
    return { id: task.id };
  });
}
