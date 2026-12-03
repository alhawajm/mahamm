import { z } from "zod";
import { projectCreateInputSchema, projectDtoSchema } from "./projects";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";
import { addCalendarDays, snapToPreviousWorkingDay } from "./time";

export const eventPlanActorHeader = "x-mahamm-event-plan-actor";
export const eventTemplateItemLimit = 80;
const id = taskIdentifierSchema;
const revision = z.string().regex(/^[a-f0-9]{64}$/u);
const count = z.number().int().nonnegative();

export const eventPlanPreviewInputSchema = z.strictObject({
  date: taskDateSchema,
});

export const eventPlanPreviewSchema = z.strictObject({
  actorId: id,
  templateId: id,
  date: taskDateSchema,
  revision,
  items: z.array(
    z.strictObject({
      id,
      title: z.string(),
      offsetDays: z.number().int(),
      dueDate: taskDateSchema,
    }),
  ),
});

export const eventPlanCreateInputSchema = z.strictObject({
  project: projectCreateInputSchema.extend({
    type: z.literal("EVENT"),
    eventDate: taskDateSchema,
  }),
  templateId: id,
  revision,
  submissionId: z.uuid().transform((value) => value.toLowerCase()),
  owners: z
    .array(z.strictObject({ itemId: id, ownerId: id }))
    .max(eventTemplateItemLimit)
    .refine(
      (rows) => new Set(rows.map(({ itemId }) => itemId)).size === rows.length,
    ),
});

export const eventPlanCreateResultSchema = z.strictObject({
  project: projectDtoSchema,
  requested: count,
  unassigned: count,
});

export const eventPlanSchema = z.strictObject({
  actorId: id,
  canAssign: z.boolean(),
  items: z.array(
    z.strictObject({ id, title: z.string(), dueDate: taskDateSchema }),
  ),
});

export const eventPlanAssignmentSchema = z.strictObject({
  stepId: id,
  ownerId: id,
});
export const eventPlanAssignmentResultSchema = z.strictObject({
  taskId: id,
  acceptance: taskDtoSchema.shape.acceptance,
});

export type EventPlan = z.infer<typeof eventPlanSchema>;
export type EventPlanPreview = z.infer<typeof eventPlanPreviewSchema>;
export type EventPlanCreateInput = z.infer<typeof eventPlanCreateInputSchema>;
export type EventPlanCreateResult = z.infer<typeof eventPlanCreateResultSchema>;

export function eventStepDueDate(
  date: string,
  offsetDays: number,
  holidays: ReadonlySet<string>,
): string {
  return snapToPreviousWorkingDay(addCalendarDays(date, offsetDays), holidays);
}
