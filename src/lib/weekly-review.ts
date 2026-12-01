import { z } from "zod";
import { taskDateSchema, taskIdentifierSchema } from "./tasks";
import {
  addCalendarDays,
  calendarWeekday,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
} from "./time";

export const weeklyReviewActorHeader = "x-mahamm-review-actor";

const id = taskIdentifierSchema;
const instant = z.iso.datetime();
const owner = z.strictObject({
  id,
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  active: z.boolean(),
});
const project = z.strictObject({ id, name: z.string() }).nullable();
const task = { id, title: z.string(), owner };
const count = z.number().int().nonnegative();

export const weeklyReviewSchema = z.strictObject({
  actorId: id,
  updatedAt: instant,
  period: z.strictObject({
    today: taskDateSchema,
    weekStart: taskDateSchema,
    weekEnd: taskDateSchema,
    previousWeekStart: taskDateSchema,
    upcomingEventThrough: taskDateSchema,
    highlighted: z.boolean(),
  }),
  review: z
    .strictObject({ id, startedAt: instant, completedAt: instant.nullable() })
    .nullable(),
  completed: z.array(
    z.strictObject({ ...task, project, completedAt: instant.nullable() }),
  ),
  blocked: z.array(
    z.strictObject({
      ...task,
      project,
      blockedReason: z.string().nullable(),
      blockedSince: instant.nullable(),
    }),
  ),
  events: z.array(
    z.strictObject({
      id,
      name: z.string(),
      date: taskDateSchema,
      progress: z.strictObject({
        done: count,
        inProgress: count,
        inReview: count,
        total: count,
      }),
    }),
  ),
  dueThisWeek: z.array(z.strictObject({ ...task, dueDate: taskDateSchema })),
});

export type WeeklyReviewData = z.infer<typeof weeklyReviewSchema>;

export function weeklyReviewPeriod(now: Date) {
  const today = todayInBusinessTz(now);
  const weekStart = startOfWorkWeek(today);
  return {
    today,
    weekStart,
    weekEnd: endOfWorkWeek(today),
    previousWeekStart: addCalendarDays(weekStart, -7),
    upcomingEventThrough: addCalendarDays(today, 30),
    highlighted: calendarWeekday(today) === 0,
  };
}
