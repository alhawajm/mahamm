import { z } from "zod";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";

const id = taskIdentifierSchema;
const instant = z.iso.datetime();
const body = z
  .string()
  .refine((value) => value.trim().length > 0 && !value.includes("\u0000"));
const itemText = body.transform((value) => value.trim());
export const taskMentionIdsSchema = z.array(id).optional();

const person = z
  .object({
    id,
    nameEn: z.string(),
    nameAr: z.string().nullable(),
    active: z.boolean(),
  })
  .strict();
const project = z
  .object({ id, name: z.string(), status: z.enum(["ACTIVE", "ARCHIVED"]) })
  .strict();
export type TaskDetailPerson = z.infer<typeof person>;

export const taskChecklistItemSchema = z
  .object({ id, text: z.string(), done: z.boolean() })
  .strict();
export type TaskChecklistItem = z.infer<typeof taskChecklistItemSchema>;

export const taskDetailEventTypes = [
  "CREATED",
  "UPDATED",
  "DUE_CHANGED",
  "OWNER_CHANGED",
  "PRIVACY_CHANGED",
  "STATUS_CHANGED",
  "BLOCKED",
  "UNBLOCKED",
  "CHECKLIST_CHANGED",
  "DECIDED_IN_REVIEW",
  "REOPENED",
  "DROPPED",
  "SPLIT_INTO",
  "ACCEPTED",
  "MERGED",
  "PLANNED",
  "ROLLED_OVER",
  "ESCALATED",
] as const;
export const taskDetailEventTypeSchema = z.enum(taskDetailEventTypes);

export const taskDetailCommentSchema = z
  .object({
    kind: z.literal("comment"),
    id,
    author: person,
    body: z.string(),
    createdAt: instant,
  })
  .strict();
export const taskDetailEventSchema = z
  .object({
    kind: z.literal("event"),
    id,
    actor: person.nullable(),
    type: taskDetailEventTypeSchema,
    createdAt: instant,
    status: taskDtoSchema.shape.status.optional(),
    dueDate: taskDateSchema.nullable().optional(),
    followUpTaskId: id.optional(),
  })
  .strict();
export type TaskDetailComment = z.infer<typeof taskDetailCommentSchema>;
export type TaskDetailEvent = z.infer<typeof taskDetailEventSchema>;
export type TaskDetailTimelineEntry = TaskDetailComment | TaskDetailEvent;

export const taskDetailDtoSchema = z
  .object({
    actor: person,
    task: taskDtoSchema,
    owner: person,
    requester: person,
    creator: person,
    reviewer: person.nullable(),
    helpers: z.array(person),
    project: project.nullable(),
    people: z.array(person),
    projects: z.array(project),
    now: instant,
    today: taskDateSchema,
    holidays: z.array(taskDateSchema),
    closedBy: person.nullable(),
    permissions: z
      .object({
        edit: z.boolean(),
        delete: z.boolean(),
        transition: z.boolean(),
        review: z.boolean(),
        privacy: z.boolean(),
        changeOwner: z.boolean(),
        comment: z.boolean(),
      })
      .strict(),
    checklist: z.array(taskChecklistItemSchema),
    timeline: z.array(
      z.discriminatedUnion("kind", [
        taskDetailCommentSchema,
        taskDetailEventSchema,
      ]),
    ),
  })
  .strict();
export type TaskDetailDto = z.infer<typeof taskDetailDtoSchema>;

export const taskChecklistActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ADD"), text: itemText }).strict(),
  z
    .object({ action: z.literal("TOGGLE"), itemId: id, done: z.boolean() })
    .strict(),
  z
    .object({
      action: z.literal("REORDER"),
      itemIds: z.array(id).refine((ids) => new Set(ids).size === ids.length),
    })
    .strict(),
]);
export const taskChecklistResultSchema = z
  .object({
    checklist: z.array(taskChecklistItemSchema),
    lastActivityAt: instant,
  })
  .strict();
export type TaskChecklistAction = z.infer<typeof taskChecklistActionSchema>;
export type TaskChecklistResult = z.infer<typeof taskChecklistResultSchema>;

export const taskCommentInputSchema = z
  .object({ body, mentionIds: taskMentionIdsSchema })
  .strict();
export const taskCommentResultSchema = z
  .object({ comment: taskDetailCommentSchema, lastActivityAt: instant })
  .strict();
export type TaskCommentInput = z.infer<typeof taskCommentInputSchema>;
export type TaskCommentResult = z.infer<typeof taskCommentResultSchema>;
