import { z } from "zod";
import { taskDateSchema, taskIdentifierSchema } from "./tasks";

export const personalStatsActorHeader = "x-mahamm-stats-actor";

const count = z.number().int().nonnegative();

export const personalStatsSchema = z.strictObject({
  actorId: taskIdentifierSchema,
  subject: z.strictObject({
    id: taskIdentifierSchema,
    nameEn: z.string(),
    nameAr: z.string().nullable(),
  }),
  updatedAt: z.iso.datetime(),
  metrics: z.strictObject({
    today: taskDateSchema,
    doneThisWeek: count,
    doneThisMonth: count,
    onTime: z.strictObject({
      onTime: count,
      completed: count,
      rate: z.number().min(0).max(1).nullable(),
    }),
    averageWorkingDays: z.number().nonnegative().nullable(),
    rolloversThisMonth: count,
    tasksRolledOverMoreThanOnce: count,
    completedByWeek: z.array(
      z.strictObject({ weekStart: taskDateSchema, count }),
    ),
  }),
});

export type PersonalStatsData = z.infer<typeof personalStatsSchema>;
