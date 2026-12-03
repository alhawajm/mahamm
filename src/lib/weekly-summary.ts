import { z } from "zod";
import { taskDateSchema, taskIdentifierSchema } from "./tasks";
import { calendarWeekday } from "./time";

export const weeklySummaryHeader = "x-mahamm-weekly-summary";
export const weeklySummaryActorHeader = "x-mahamm-weekly-summary-actor";
export const weeklySummaryNotificationType = "WEEKLY_SUMMARY";
export const weeklySummaryNotificationPrefix = "summary:in-app:";
export const weeklySummaryPath = "/overview/weekly-summary";
export const weeklySummaryAttentionLimit = 7;
export const weeklySummaryHighlightLimit = 5;

export const weeklySummaryWeekSchema = taskDateSchema.pipe(
  z.string().refine((date) => calendarWeekday(date) === 0),
);

export function weeklySummaryHref(weekStart: string) {
  return `${weeklySummaryPath}?week=${encodeURIComponent(weekStart)}`;
}

const id = taskIdentifierSchema;
const count = z.number().int().nonnegative();
const health = z.enum(["ON_TRACK", "AT_RISK", "OFF_TRACK"]);
const comparison = z.strictObject({
  value: count,
  change: z.number().int().nullable(),
});
const taskAttention = {
  taskId: id,
  title: z.string(),
  count,
};
const attention = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ESCALATED"), ...taskAttention }),
  z.strictObject({ kind: z.literal("ROLLOVER"), ...taskAttention }),
  z.strictObject({ kind: z.literal("BLOCKED"), ...taskAttention }),
  z.strictObject({
    kind: z.literal("WORKLOAD"),
    ownerId: id,
    nameEn: z.string(),
    nameAr: z.string().nullable(),
    count,
  }),
  z.strictObject({
    kind: z.literal("EVENT"),
    projectId: id,
    name: z.string(),
    health,
  }),
]);
const project = z.strictObject({ id, name: z.string() });

export const weeklySummaryDecisionActionSchema = z.enum([
  "NEW_DATE",
  "HAND_OVER",
  "DROP",
  "SPLIT",
  "ADD_HELPER",
]);

export const weeklySummarySchema = z.strictObject({
  actorId: id,
  report: z
    .strictObject({
      weekStart: weeklySummaryWeekSchema,
      from: taskDateSchema,
      through: taskDateSchema,
      publishedAt: z.iso.datetime(),
      metrics: z.strictObject({
        done: comparison,
        onTime: comparison.extend({ value: count.max(100).nullable() }),
        late: comparison,
        blocked: comparison,
      }),
      attention: z.array(attention).max(weeklySummaryAttentionLimit),
      decisions: z
        .array(
          z.strictObject({
            id,
            taskId: id,
            title: z.string(),
            action: weeklySummaryDecisionActionSchema,
          }),
        )
        .nullable(),
      events: z.array(
        project.extend({
          date: taskDateSchema,
          progress: z.number().min(0).max(1),
          health,
        }),
      ),
      highlights: z
        .array(project.extend({ done: count }))
        .max(weeklySummaryHighlightLimit),
    })
    .nullable(),
});

export type WeeklySummary = z.infer<typeof weeklySummarySchema>;
