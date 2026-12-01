import { z } from "zod";
import { taskDropInputSchema } from "./task-lifecycle";
import { taskDateSchema, taskIdentifierSchema } from "./tasks";

const submission = {
  decisionId: z.uuid().transform((id) => id.toLowerCase()),
  taskId: taskIdentifierSchema,
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
};

export const weeklyReviewDecisionSchema = z.discriminatedUnion("action", [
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
]);

export type WeeklyReviewDecision = z.infer<typeof weeklyReviewDecisionSchema>;
