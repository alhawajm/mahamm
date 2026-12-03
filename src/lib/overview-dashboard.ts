import { z } from "zod";
import { overviewAttentionLimit } from "./overview-attention";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";

const id = taskIdentifierSchema;
const count = z.number().int().nonnegative();
const ratio = z.number().min(0).max(1);
const projectLink = z.strictObject({ id, name: z.string() });
const person = z.strictObject({
  id,
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  active: z.boolean(),
});
const health = z.strictObject({
  status: z.enum(["ON_TRACK", "AT_RISK", "OFF_TRACK"]),
  reason: z.enum([
    "ON_TRACK",
    "OVERDUE",
    "BLOCKED",
    "ESCALATED",
    "EVENT_OVERDUE",
    "EVENT_PROGRESS",
  ]),
  count,
});
const project = projectLink.extend({
  type: z.enum(["STANDARD", "EVENT"]),
  eventDate: taskDtoSchema.shape.dueDate,
  metrics: z.strictObject({
    done: count,
    total: count,
    inProgress: count,
    inReview: count,
    open: count,
    progress: ratio,
    health,
  }),
});
const taskLink = z.strictObject({
  id,
  title: taskDtoSchema.shape.title,
  owner: person,
  project: projectLink.nullable(),
});
const supplementalAttention = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("ROLLOVER"),
    task: taskLink,
    rolloverCount: count,
  }),
  z.strictObject({
    kind: z.literal("BLOCKED"),
    task: taskLink,
    blockedDays: count,
  }),
  z.strictObject({ kind: z.literal("WORKLOAD"), person, count }),
  z.strictObject({ kind: z.literal("EVENT"), project: projectLink, health }),
]);
const snapshot = {
  actorId: id,
  today: taskDateSchema,
  updatedAt: z.iso.datetime(),
};

export const overviewDashboardSchema = z.strictObject({
  ...snapshot,
  tiles: z.strictObject({
    doneThisWeek: count,
    priorFourWeekAverage: z.number().nonnegative(),
    onTime: z.strictObject({
      onTime: count,
      completed: count,
      rate: ratio.nullable(),
    }),
    lateNow: count,
    blockedNow: count,
  }),
  completedByWeek: z.array(
    z.strictObject({ weekStart: taskDateSchema, count }),
  ),
  projects: z.array(project),
  upcomingEvents: z.array(project),
  workload: z.strictObject({
    limit: count,
    people: z.array(person.omit({ active: true }).extend({ count })),
  }),
  supplementalAttention: z
    .array(supplementalAttention)
    .max(overviewAttentionLimit),
});

export const overviewTileSchema = z.enum(["done", "onTime", "late", "blocked"]);

export const overviewTileDataSchema = z.strictObject({
  ...snapshot,
  tile: overviewTileSchema,
  tasks: z.array(
    taskLink.extend({
      status: taskDtoSchema.shape.status,
      dueDate: taskDtoSchema.shape.dueDate,
      dueTime: taskDtoSchema.shape.dueTime,
      completedAt: taskDtoSchema.shape.completedAt,
      deadlineAt: z.iso.datetime().nullable(),
      onTime: z.enum(["ON_TIME", "LATE", "UNKNOWN"]).nullable(),
    }),
  ),
});

export type OverviewDashboardData = z.infer<typeof overviewDashboardSchema>;
export type OverviewSupplementalAttention = z.infer<
  typeof supplementalAttention
>;
export type OverviewTile = z.infer<typeof overviewTileSchema>;
export type OverviewTileData = z.infer<typeof overviewTileDataSchema>;
