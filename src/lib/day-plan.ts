import { z } from "zod";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";
import {
  addWorkingDays,
  deadlineInstant,
  endOfWorkWeek,
  isWorkingDay,
  todayInBusinessTz,
} from "./time";

export const dayPlanOpenStatuses = [
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
] as const;
const suggestionReasons = [
  "IN_PROGRESS",
  "DUE_TODAY",
  "DUE_THIS_WEEK",
  "HIGH_PRIORITY",
] as const;
const id = taskIdentifierSchema;
const instant = z.iso.datetime();
const task = z
  .object({
    id,
    title: z.string(),
    status: z.enum(dayPlanOpenStatuses),
    priority: taskDtoSchema.shape.priority,
    dueDate: taskDateSchema,
    dueTime: taskDtoSchema.shape.dueTime,
    plannedDate: taskDateSchema.nullable(),
    updatedAt: instant,
    isPrivate: z.boolean(),
    project: z.object({ id, name: z.string() }).strict().nullable(),
    canHandOver: z.boolean(),
  })
  .strict();
const suggestion = task.extend({ reason: z.enum(suggestionReasons) }).strict();
const taskVersion = z.object({ taskId: id, updatedAt: instant }).strict();
const decision = z.discriminatedUnion("action", [
  taskVersion.extend({ action: z.literal("TODAY") }).strict(),
  taskVersion
    .extend({ action: z.literal("NEW_DATE"), dueDate: taskDateSchema })
    .strict(),
  taskVersion.extend({ action: z.literal("HAND_OVER"), ownerId: id }).strict(),
  taskVersion
    .extend({
      action: z.literal("DROP"),
      reason: z
        .string()
        .trim()
        .min(1)
        .refine((value) => !value.includes("\u0000")),
    })
    .strict(),
]);

export const dayPlanContextSchema = z
  .object({
    actorId: id,
    now: instant,
    today: taskDateSchema,
    plannedAt: instant.nullable(),
    workingDay: z.boolean(),
    holidays: z.array(taskDateSchema),
    usualCompleted: z.number().nonnegative().nullable(),
    people: z.array(
      z
        .object({ id, nameEn: z.string(), nameAr: z.string().nullable() })
        .strict(),
    ),
    overdue: z.array(task),
    suggestions: z.array(suggestion),
  })
  .strict();

export const dayPlanInputSchema = z
  .object({
    actorId: id,
    date: taskDateSchema,
    submissionId: z.uuid(),
    decisions: z.array(decision),
    selections: z.array(taskVersion),
  })
  .strict()
  .refine(({ decisions, selections }) => {
    const ids = [...decisions, ...selections].map(({ taskId }) => taskId);
    return new Set(ids).size === ids.length;
  });
export const dayPlanResultSchema = z
  .object({ date: taskDateSchema, plannedAt: instant })
  .strict();

export type DayPlanTask = z.infer<typeof task>;
export type DayPlanSuggestion = z.infer<typeof suggestion>;
export type DayPlanDecision = z.infer<typeof decision>;
export type DayPlanContext = z.infer<typeof dayPlanContextSchema>;
export type DayPlanInput = z.infer<typeof dayPlanInputSchema>;
export type DayPlanResult = z.infer<typeof dayPlanResultSchema>;

export function planPromptHideAt(
  now: Date,
  holidays: ReadonlySet<string>,
  at = "12:00",
): string | null {
  const today = todayInBusinessTz(now);
  if (!isWorkingDay(today, holidays)) return null;
  const hideAt = deadlineInstant(today, at);
  return now < hideAt ? hideAt.toISOString() : null;
}

/** Work from fully elapsed working days; a partial onboarding day gives no history. */
export function planHistoryDates(
  today: string,
  onboardedAt: Date | null,
  holidays: ReadonlySet<string>,
): string[] {
  if (!onboardedAt) return [];
  const started = todayInBusinessTz(onboardedAt);
  const dates: string[] = [];
  let date = today;
  while (dates.length < 20) {
    date = addWorkingDays(date, -1, holidays);
    if (date <= started) break;
    dates.unshift(date);
  }
  return dates;
}

export function usualCompletedTasks(
  historyDates: readonly string[],
  completedDates: readonly string[],
): number | null {
  if (historyDates.length < 10) return null;
  const counts = new Map(historyDates.map((date) => [date, 0]));
  for (const date of completedDates) {
    const value = counts.get(date);
    if (value !== undefined) counts.set(date, value + 1);
  }
  const sorted = [...counts.values()].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

type Work = Pick<DayPlanTask, "dueDate" | "dueTime" | "priority"> & {
  status: string;
};

export function dayPlanIsOverdue(
  task: Pick<Work, "dueDate" | "dueTime">,
  now: Date,
): boolean {
  return deadlineInstant(task.dueDate, task.dueTime) < now;
}

export function dayPlanSuggestionReason(
  task: Work,
  today: string,
): DayPlanSuggestion["reason"] | null {
  if (task.status === "IN_PROGRESS") return "IN_PROGRESS";
  if (task.dueDate === today) return "DUE_TODAY";
  if (task.dueDate > today && task.dueDate <= endOfWorkWeek(today))
    return "DUE_THIS_WEEK";
  return task.priority === "NORMAL" ? null : "HIGH_PRIORITY";
}

const priorities = { URGENT: 0, HIGH: 1, NORMAL: 2 };
export function compareDayPlanTasks(a: DayPlanTask, b: DayPlanTask): number {
  return (
    a.dueDate.localeCompare(b.dueDate) ||
    (a.dueTime ?? "23:59").localeCompare(b.dueTime ?? "23:59") ||
    priorities[a.priority] - priorities[b.priority] ||
    a.id.localeCompare(b.id)
  );
}
export function compareDayPlanSuggestions(
  a: DayPlanSuggestion,
  b: DayPlanSuggestion,
): number {
  return (
    suggestionReasons.indexOf(a.reason) - suggestionReasons.indexOf(b.reason) ||
    compareDayPlanTasks(a, b)
  );
}
