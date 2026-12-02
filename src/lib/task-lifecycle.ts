import { z } from "zod";
import type { Prisma, Task } from "../generated/prisma/client";
import { taskMentionIdsSchema } from "./task-detail";
import { taskIdentifierSchema } from "./tasks";
import {
  calendarDateFromStorage,
  deadlineInstant,
  todayInBusinessTz,
} from "./time";

const text = z.string().refine((value) => !value.includes("\u0000"));
const reason = text.trim().min(1);
const comment = text.refine((value) => value.trim().length > 0);

export const taskDropInputSchema = z
  .object({ action: z.literal("DROP"), reason })
  .strict();

export const taskStatusInputSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("START"),
      startAnyway: z.boolean().default(false),
      pauseTaskId: taskIdentifierSchema.optional(),
    })
    .strict()
    .refine(
      ({ startAnyway, pauseTaskId }) =>
        !startAnyway || pauseTaskId === undefined,
    ),
  z.object({ action: z.literal("PAUSE") }).strict(),
  z.object({ action: z.literal("COMPLETE") }).strict(),
  z
    .object({
      action: z.literal("SEND_FOR_REVIEW"),
      reviewerId: taskIdentifierSchema.optional(),
    })
    .strict(),
  z.object({ action: z.literal("APPROVE") }).strict(),
  z.object({ action: z.literal("RETURN"), comment }).strict(),
  taskDropInputSchema,
  z.object({ action: z.literal("REOPEN") }).strict(),
]);
export const taskBlockInputSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("BLOCK"),
      reason,
      mentionIds: taskMentionIdsSchema,
    })
    .strict(),
  z.object({ action: z.literal("UNBLOCK") }).strict(),
]);
export type TaskStatusInput = z.infer<typeof taskStatusInputSchema>;
export type TaskBlockInput = z.infer<typeof taskBlockInputSchema>;
export const taskWipActorHeader = "x-mahamm-wip-actor";
export const taskWipOptionsSchema = z.strictObject({
  pauseOptions: z.array(
    z.strictObject({ id: taskIdentifierSchema, title: z.string() }),
  ),
});
export type TaskWipOptions = z.infer<typeof taskWipOptionsSchema>;
export type LifecycleTask = Readonly<
  Pick<
    Task,
    | "status"
    | "acceptance"
    | "ownerId"
    | "reviewerId"
    | "dueDate"
    | "dueTime"
    | "startedAt"
    | "completedAt"
    | "droppedAt"
    | "dropReason"
    | "isBlocked"
    | "blockedReason"
    | "blockedSince"
    | "plannedDate"
  >
>;
export type LifecyclePlan = {
  data: Partial<
    Pick<
      Task,
      | "status"
      | "reviewerId"
      | "startedAt"
      | "completedAt"
      | "droppedAt"
      | "dropReason"
      | "isBlocked"
      | "blockedReason"
      | "blockedSince"
      | "plannedDate"
    >
  >;
  events: { type: string; data: Prisma.InputJsonObject }[];
};

export class LifecycleError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "CONFLICT") {
    super(code);
    this.name = "LifecycleError";
  }
}

export const taskStatusTransitions = {
  START: { from: ["TODO"], to: "IN_PROGRESS" },
  PAUSE: { from: ["IN_PROGRESS"], to: "TODO" },
  COMPLETE: { from: ["TODO", "IN_PROGRESS"], to: "DONE" },
  SEND_FOR_REVIEW: { from: ["IN_PROGRESS"], to: "IN_REVIEW" },
  APPROVE: { from: ["IN_REVIEW"], to: "DONE" },
  RETURN: { from: ["IN_REVIEW"], to: "IN_PROGRESS" },
  DROP: { from: ["TODO", "IN_PROGRESS", "IN_REVIEW"], to: "DROPPED" },
  REOPEN: { from: ["DONE", "DROPPED"], to: "TODO" },
} as const;
const open: readonly Task["status"][] = ["TODO", "IN_PROGRESS", "IN_REVIEW"];

export function taskStatusPermission(
  action: TaskStatusInput["action"],
  acceptance: Task["acceptance"],
) {
  if (action === "APPROVE" || action === "RETURN") return "task.review";
  return action === "DROP" && acceptance !== "ACCEPTED"
    ? "task.cancel"
    : "task.transition";
}

function today(now: Date): string {
  try {
    return todayInBusinessTz(now);
  } catch {
    throw new LifecycleError("INVALID_INPUT");
  }
}

function storedDate(value: Date): string {
  try {
    return calendarDateFromStorage(value);
  } catch {
    throw new LifecycleError("INVALID_INPUT");
  }
}

function acceptedDeadline(task: LifecycleTask) {
  if (!task.dueDate) throw new LifecycleError("INVALID_INPUT");
  const dueDate = storedDate(task.dueDate);
  try {
    return {
      ownerId: task.ownerId,
      dueDate,
      dueTime: task.dueTime,
      deadlineAt: deadlineInstant(dueDate, task.dueTime).toISOString(),
    };
  } catch {
    throw new LifecycleError("INVALID_INPUT");
  }
}

function blockedDuration(task: LifecycleTask, now: Date): number {
  const since = task.blockedSince;
  if (!(since instanceof Date) || !Number.isFinite(since.getTime()))
    throw new LifecycleError("CONFLICT");
  const duration = now.getTime() - since.getTime();
  if (duration < 0) throw new LifecycleError("CONFLICT");
  return duration;
}

/** Pure state/data plan; the service owns authority, WIP and comment persistence. */
export function planStatusChange(
  task: LifecycleTask,
  input: TaskStatusInput,
  now: Date,
  reviewerId?: string,
): LifecyclePlan {
  const parsed = taskStatusInputSchema.safeParse(input);
  if (!parsed.success) throw new LifecycleError("INVALID_INPUT");
  const command = parsed.data;
  const businessToday = today(now);
  if (command.action !== "DROP" && task.acceptance !== "ACCEPTED")
    throw new LifecycleError("CONFLICT");
  const completion =
    task.acceptance === "ACCEPTED" ? acceptedDeadline(task) : null;
  const transition = taskStatusTransitions[command.action];
  if (!(transition.from as readonly Task["status"][]).includes(task.status))
    throw new LifecycleError("CONFLICT");
  const data: LifecyclePlan["data"] = { status: transition.to };
  let metadata: Prisma.InputJsonObject = {
    from: task.status,
    to: transition.to,
    action: command.action,
  };
  if (command.action === "START" || command.action === "RETURN")
    data.startedAt = task.startedAt ?? now;
  if (command.action === "SEND_FOR_REVIEW") {
    const resolved = taskIdentifierSchema.safeParse(reviewerId);
    if (!resolved.success) throw new LifecycleError("INVALID_INPUT");
    data.reviewerId = resolved.data;
  }
  if (command.action === "REOPEN") {
    data.completedAt = null;
    data.droppedAt = null;
    data.dropReason = null;
  }
  if (command.action === "DROP") {
    data.dropReason = command.reason;
    metadata = { ...metadata, reason: command.reason };
  }
  const closing = transition.to === "DONE" || transition.to === "DROPPED";
  if (closing) {
    data.completedAt = transition.to === "DONE" ? now : null;
    data.droppedAt = transition.to === "DROPPED" ? now : null;
    data.dropReason = command.action === "DROP" ? command.reason : null;
    data.isBlocked = false;
    data.blockedReason = null;
    data.blockedSince = null;
    if (transition.to === "DONE" && completion)
      metadata = { ...metadata, completion };
    if (task.plannedDate) {
      const plannedDate = storedDate(task.plannedDate);
      if (plannedDate > businessToday) {
        data.plannedDate = null;
        metadata = { ...metadata, clearedPlannedDate: plannedDate };
      }
    }
  }
  const type =
    command.action === "DROP"
      ? "DROPPED"
      : command.action === "REOPEN"
        ? "REOPENED"
        : "STATUS_CHANGED";
  const events: LifecyclePlan["events"] = [{ type, data: metadata }];
  if (closing && task.isBlocked)
    events.push({
      type: "UNBLOCKED",
      data: { durationMs: blockedDuration(task, now), byClosing: true },
    });
  return { data, events };
}

export function planBlockChange(
  task: LifecycleTask,
  input: TaskBlockInput,
  now: Date,
): LifecyclePlan {
  const parsed = taskBlockInputSchema.safeParse(input);
  if (!parsed.success) throw new LifecycleError("INVALID_INPUT");
  const command = parsed.data;
  today(now);
  if (task.acceptance !== "ACCEPTED" || !open.includes(task.status))
    throw new LifecycleError("CONFLICT");
  acceptedDeadline(task);
  if (command.action === "BLOCK") {
    if (task.isBlocked) throw new LifecycleError("CONFLICT");
    return {
      data: {
        isBlocked: true,
        blockedReason: command.reason,
        blockedSince: now,
      },
      events: [{ type: "BLOCKED", data: { reason: command.reason } }],
    };
  }
  if (!task.isBlocked) throw new LifecycleError("CONFLICT");
  return {
    data: { isBlocked: false, blockedReason: null, blockedSince: null },
    events: [
      { type: "UNBLOCKED", data: { durationMs: blockedDuration(task, now) } },
    ],
  };
}
