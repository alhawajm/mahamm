import { z } from "zod";
import { myDayKey } from "./my-day-key";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";
import { addCalendarDays, calendarDateFromParts } from "./time";

export const taskCalendarActorHeader = "x-mahamm-calendar-actor";

export const taskCalendarMonthSchema = z
  .string()
  .length(7)
  .regex(/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/u);

const calendarTask = taskDtoSchema
  .pick({ id: true, title: true, dueTime: true, isPrivate: true })
  .extend({
    dueDate: taskDateSchema,
    status: taskDtoSchema.shape.status.exclude(["DROPPED"]),
    project: z.strictObject({ name: z.string() }).nullable(),
  });

export const taskCalendarSchema = z.strictObject({
  actorId: taskIdentifierSchema,
  today: taskDateSchema,
  month: taskCalendarMonthSchema,
  holidays: z.array(taskDateSchema),
  tasks: z.array(calendarTask),
});
export type TaskCalendar = z.infer<typeof taskCalendarSchema>;

export const taskCalendarKey = (actorId: string) =>
  [...myDayKey(actorId), "calendar"] as const;

export function taskCalendarMonthRange(month: string) {
  const value = taskCalendarMonthSchema.parse(month);
  const [year, monthNumber] = value.split("-").map(Number);
  return {
    first: `${value}-01`,
    last:
      monthNumber === 12
        ? `${value}-31`
        : addCalendarDays(calendarDateFromParts(year, monthNumber + 1, 1), -1),
  };
}
