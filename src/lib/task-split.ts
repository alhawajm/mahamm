import { z } from "zod";
import type { Project, Task } from "../generated/prisma/client";
import { taskCreateInputSchema, taskDateSchema } from "./tasks";
import { calendarDateFromStorage, deadlineInstant } from "./time";

export const taskSplitFields = {
  title: taskCreateInputSchema.shape.title,
  dueDate: taskDateSchema,
};

export const taskSplitInputSchema = z.strictObject(taskSplitFields);
export type TaskSplitInput = z.infer<typeof taskSplitInputSchema>;

export const myDayTaskSplitSchema = taskSplitInputSchema.extend({
  decisionId: z.uuid().transform((value) => value.toLowerCase()),
  revision: z.string().regex(/^[a-f0-9]{64}$/u),
});
export type MyDayTaskSplit = z.infer<typeof myDayTaskSplitSchema>;
export const myDayTaskSplitActorHeader = "x-mahamm-split-actor";
export const taskSplitCapabilityHeader = "x-mahamm-task-split";

export function isTaskOverdueForSplit(
  dueDate: Date | null,
  dueTime: string | null,
  now: Date,
): boolean {
  return (
    dueDate !== null &&
    deadlineInstant(calendarDateFromStorage(dueDate), dueTime) < now
  );
}

export function canOfferTaskSplit(
  task: Pick<Task, "dueDate" | "dueTime"> & {
    owner: { active: boolean };
    requester: { active: boolean };
    project: Pick<Project, "status"> | null;
  },
  now: Date,
) {
  return (
    task.owner.active &&
    task.requester.active &&
    (task.project === null || task.project.status === "ACTIVE") &&
    isTaskOverdueForSplit(task.dueDate, task.dueTime, now)
  );
}
