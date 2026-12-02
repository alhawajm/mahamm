import { z } from "zod";
import type { Task } from "../generated/prisma/client";
import { taskDateSchema, taskIdentifierSchema } from "./tasks";
import {
  addCalendarDays,
  calendarDateFromStorage,
  calendarWeekday,
  deadlineInstant,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
} from "./time";

export const weeklyReviewActorHeader = "x-mahamm-review-actor";
export const weeklyReviewModeHeader = "x-mahamm-review-mode";
export const weeklyReviewOpenStatuses = [
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
] as const;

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
const revision = z.string().regex(/^[a-f0-9]{64}$/u);

export const weeklyReviewSchema = z
  .strictObject({
    actorId: id,
    presenting: z.boolean(),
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
    decisions: z.array(
      z.strictObject({
        ...task,
        project,
        dueDate: taskDateSchema,
        rolloverCount: count,
        revision,
        actions: z.array(z.enum(["NEW_DATE", "HAND_OVER", "SPLIT", "DROP"])),
      }),
    ),
    blocked: z.array(
      z.strictObject({
        ...task,
        project,
        blockedReason: z.string().nullable(),
        blockedSince: instant.nullable(),
        revision,
        canAddHelper: z.boolean(),
        helperIds: z.array(id),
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
    people: z.array(owner),
    holidays: z.array(taskDateSchema),
    load: z.strictObject({
      total: count,
      people: z.array(z.strictObject({ person: owner, count })),
    }),
    canFinish: z.boolean(),
  })
  .refine(({ presenting, load }) => !presenting || load.people.length === 0);

export type WeeklyReviewData = z.infer<typeof weeklyReviewSchema>;

type ReviewCandidate = Pick<
  Task,
  | "status"
  | "acceptance"
  | "isPrivate"
  | "dueDate"
  | "dueTime"
  | "rolloverCount"
>;

export function isWeeklyReviewCandidate(task: ReviewCandidate, now: Date) {
  return (
    !task.isPrivate &&
    task.acceptance === "ACCEPTED" &&
    weeklyReviewOpenStatuses.some((status) => status === task.status) &&
    task.dueDate !== null &&
    (task.rolloverCount > 0 ||
      deadlineInstant(calendarDateFromStorage(task.dueDate), task.dueTime) <
        now)
  );
}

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
