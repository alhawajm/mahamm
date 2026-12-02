import { z } from "zod";
import { taskDropInputSchema } from "./task-lifecycle";
import { taskSplitFields } from "./task-split";
import { taskDateSchema, taskIdentifierSchema } from "./tasks";

const submission = {
  weekStart: taskDateSchema,
  decisionId: z.uuid().transform((id) => id.toLowerCase()),
  taskId: taskIdentifierSchema,
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
};

export const weeklyReviewMutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      ...submission,
      action: z.literal("NEW_DATE"),
      dueDate: taskDateSchema,
    })
    .strict(),
  z
    .object({
      ...submission,
      action: z.literal("HAND_OVER"),
      ownerId: taskIdentifierSchema,
    })
    .strict(),
  taskDropInputSchema.extend(submission),
  z.strictObject({
    ...submission,
    action: z.literal("SPLIT"),
    ...taskSplitFields,
  }),
  z.strictObject({
    ...submission,
    action: z.literal("ADD_HELPER"),
    helperId: taskIdentifierSchema,
  }),
  z.strictObject({ action: z.literal("FINISH"), weekStart: taskDateSchema }),
]);

export type WeeklyReviewMutation = z.infer<typeof weeklyReviewMutationSchema>;
export type WeeklyReviewDecision = Exclude<
  WeeklyReviewMutation,
  { action: "FINISH" }
>;
