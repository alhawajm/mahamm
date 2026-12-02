import { z } from "zod";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";

export const overviewAttentionActorHeader = "x-mahamm-overview-actor";
export const overviewAttentionLimit = 5;

const id = taskIdentifierSchema;
const person = z.strictObject({
  id,
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  active: z.boolean(),
});

const task = z.strictObject({
  id,
  title: taskDtoSchema.shape.title,
  dueDate: taskDateSchema,
  dueTime: taskDtoSchema.shape.dueTime,
  daysLate: z.number().int().nonnegative(),
  owner: person,
  requesterId: id,
  project: z.strictObject({ id, name: z.string() }).nullable(),
  canHandOver: z.boolean(),
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
});

export const overviewAttentionSchema = z.strictObject({
  actorId: id,
  today: taskDateSchema,
  updatedAt: z.iso.datetime(),
  holidays: z.array(taskDateSchema),
  people: z.array(person),
  tasks: z.array(task).max(overviewAttentionLimit),
});

export type OverviewAttentionData = z.infer<typeof overviewAttentionSchema>;
export type OverviewAttentionTask = z.infer<typeof task>;
