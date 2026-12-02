import { z } from "zod";
import { taskDropInputSchema } from "./task-lifecycle";
import { taskSplitFields } from "./task-split";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";

export const overviewAttentionActorHeader = "x-mahamm-overview-actor";
export const overviewAttentionLimit = 5;

const id = taskIdentifierSchema;
const revision = z.string().regex(/^[a-f0-9]{64}$/u);
const submission = {
  taskId: id,
  revision,
  decisionId: z.uuid().transform((value) => value.toLowerCase()),
};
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
  canSplit: z.boolean(),
  revision,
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

export const overviewAttentionDecisionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    ...submission,
    action: z.literal("NEW_DATE"),
    dueDate: taskDateSchema,
  }),
  z.strictObject({
    ...submission,
    action: z.literal("HAND_OVER"),
    ownerId: id,
  }),
  taskDropInputSchema.extend(submission),
  z.strictObject({
    ...submission,
    action: z.literal("SPLIT"),
    ...taskSplitFields,
  }),
]);
export type OverviewAttentionDecision = z.infer<
  typeof overviewAttentionDecisionSchema
>;
