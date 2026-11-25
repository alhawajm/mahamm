import { z } from "zod";
import { taskDtoSchema, taskIdentifierSchema } from "./tasks";

export const myTasksActorHeader = "x-mahamm-my-tasks-actor";

const taskListItemSchema = taskDtoSchema
  .pick({
    id: true,
    title: true,
    status: true,
    dueDate: true,
    dueTime: true,
    isPrivate: true,
    isBlocked: true,
    blockedReason: true,
  })
  .extend({
    project: z.strictObject({ name: z.string() }).nullable(),
    latestNote: z
      .strictObject({
        body: z.string(),
        createdAt: z.iso.datetime(),
        author: z.strictObject({
          nameEn: z.string(),
          nameAr: z.string().nullable(),
          active: z.boolean(),
        }),
      })
      .nullable(),
  });

export const myTasksSchema = z.strictObject({
  actorId: taskIdentifierSchema,
  tasks: z.array(taskListItemSchema),
});

export type MyTasks = z.infer<typeof myTasksSchema>;
export type MyTaskListItem = MyTasks["tasks"][number];
