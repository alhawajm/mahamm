import { z } from "zod";
import { taskDateSchema } from "./tasks";

export const taskRecurrenceActorHeader = "x-mahamm-recurrence-actor";
export const recurrenceWeekdays = [0, 1, 2, 3, 4] as const;
export const maximumRecurrenceWeeks = 52;

const selectedWeekdays = z
  .array(z.number().int().min(recurrenceWeekdays[0]).max(recurrenceWeekdays[4]))
  .min(1)
  .max(recurrenceWeekdays.length)
  .refine((weekdays) => new Set(weekdays).size === weekdays.length)
  .transform((weekdays) => weekdays.sort((first, second) => first - second));

export const taskRecurrenceInputSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("SAVE"),
    weekdays: selectedWeekdays,
    everyNWeeks: z.number().int().min(1).max(maximumRecurrenceWeeks),
  }),
  z.strictObject({ action: z.literal("STOP") }),
]);
export type TaskRecurrenceInput = z.infer<typeof taskRecurrenceInputSchema>;

export const taskRecurrenceSchema = z
  .strictObject({
    canManage: z.boolean(),
    rule: z
      .strictObject({
        // The read shape also accepts stored legacy weekend schedules.
        weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
        everyNWeeks: z.number().int().min(1).max(2_147_483_647),
        nextDueDate: taskDateSchema,
      })
      .nullable(),
  })
  .refine(({ canManage, rule }) => canManage || rule === null);
export type TaskRecurrenceDto = z.infer<typeof taskRecurrenceSchema>;
