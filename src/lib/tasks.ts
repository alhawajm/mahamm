import { z } from "zod";
import type { Task } from "../generated/prisma/client";
import { calendarDateFromParts, calendarDateFromStorage } from "./time";

const text = z.string().refine((value) => !value.includes("\u0000"));
const identifier = text.trim().min(1);
export const taskIdentifierSchema = identifier;
const nullableText = text.nullable();
export const taskDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    try {
      const [year, month, day] = value.split("-").map(Number);
      return calendarDateFromParts(year, month, day) === value;
    } catch {
      return false;
    }
  });
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const priority = z.enum(["NORMAL", "HIGH", "URGENT"]);
const editable = {
  title: text.trim().min(1),
  description: nullableText,
  ownerId: identifier,
  requesterId: identifier,
  projectId: identifier.nullable(),
  dueDate: taskDateSchema.nullable(),
  dueTime: time.nullable(),
  priority,
  isPrivate: z.boolean(),
};

export const taskCreateInputSchema = z
  .object({
    ...editable,
    description: nullableText.optional(),
    ownerId: identifier.optional(),
    requesterId: identifier.optional(),
    projectId: identifier.nullable().optional(),
    dueDate: taskDateSchema.nullable().optional(),
    dueTime: time.nullable().optional(),
    priority: priority.default("NORMAL"),
    isPrivate: z.boolean().default(false),
    assignDirectly: z.boolean().default(false),
    checklist: z.array(text.trim().min(1)).optional(),
  })
  .strict();
export const taskUpdateInputSchema = z
  .object(editable)
  .partial()
  .strict()
  .refine((value) => Object.values(value).some((field) => field !== undefined))
  .transform((value) => {
    const patch = { ...value };
    for (const key of Object.keys(patch) as (keyof typeof patch)[])
      if (patch[key] === undefined) delete patch[key];
    return patch;
  });
export type TaskCreateInput = z.infer<typeof taskCreateInputSchema>;
export type TaskUpdateInput = z.infer<typeof taskUpdateInputSchema>;

const instant = z.iso.datetime();
export const taskDtoSchema = z
  .object({
    id: identifier,
    title: text,
    description: nullableText,
    ownerId: identifier,
    creatorId: identifier,
    requesterId: identifier,
    projectId: identifier.nullable(),
    reviewerId: identifier.nullable(),
    status: z.enum(["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "DROPPED"]),
    acceptance: z.enum(["PENDING", "ACCEPTED", "DECLINED"]),
    priority,
    dueDate: taskDateSchema.nullable(),
    dueTime: time.nullable(),
    plannedDate: taskDateSchema.nullable(),
    isPrivate: z.boolean(),
    isBlocked: z.boolean(),
    blockedReason: nullableText,
    blockedSince: instant.nullable(),
    rolloverCount: z.number().int().nonnegative(),
    lastActivityAt: instant,
    startedAt: instant.nullable(),
    completedAt: instant.nullable(),
    droppedAt: instant.nullable(),
    dropReason: nullableText,
    createdAt: instant,
    updatedAt: instant,
  })
  .strict();
export type TaskDto = z.infer<typeof taskDtoSchema>;

/** Internal search/index fields never cross the API boundary. */
export function taskDto(task: Task): TaskDto {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    ownerId: task.ownerId,
    creatorId: task.creatorId,
    requesterId: task.requesterId,
    projectId: task.projectId,
    reviewerId: task.reviewerId,
    status: task.status,
    acceptance: task.acceptance,
    priority: task.priority,
    dueDate: task.dueDate ? calendarDateFromStorage(task.dueDate) : null,
    dueTime: task.dueTime,
    plannedDate: task.plannedDate
      ? calendarDateFromStorage(task.plannedDate)
      : null,
    isPrivate: task.isPrivate,
    isBlocked: task.isBlocked,
    blockedReason: task.blockedReason,
    blockedSince: task.blockedSince?.toISOString() ?? null,
    rolloverCount: task.rolloverCount,
    lastActivityAt: task.lastActivityAt.toISOString(),
    startedAt: task.startedAt?.toISOString() ?? null,
    completedAt: task.completedAt?.toISOString() ?? null,
    droppedAt: task.droppedAt?.toISOString() ?? null,
    dropReason: task.dropReason,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
}
