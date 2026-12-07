import { z } from "zod";
import { decisionRulesSchema } from "./needs-decision";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";
import { deadlineInstant, todayInBusinessTz } from "./time";

const person = z
  .object({
    id: taskIdentifierSchema,
    nameEn: z.string(),
    nameAr: z.string().nullable(),
  })
  .strict();

export const myDayTaskSchema = taskDtoSchema
  .pick({
    id: true,
    title: true,
    description: true,
    ownerId: true,
    requesterId: true,
    reviewerId: true,
    projectId: true,
    status: true,
    priority: true,
    dueDate: true,
    dueTime: true,
    plannedDate: true,
    isPrivate: true,
    isBlocked: true,
    blockedReason: true,
    rolloverCount: true,
    completedAt: true,
    startedAt: true,
    lastActivityAt: true,
    createdAt: true,
  })
  .extend({
    owner: person,
    project: z
      .object({ id: taskIdentifierSchema, name: z.string() })
      .strict()
      .nullable(),
    checklist: z
      .object({
        total: z.number().int().nonnegative(),
        done: z.number().int().nonnegative(),
      })
      .strict(),
    canTransition: z.boolean(),
    canReview: z.boolean(),
    canSchedule: z.boolean(),
    canHandOver: z.boolean(),
    splitRevision: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
  })
  .strict();

export const myDayDtoSchema = z
  .object({
    actor: person,
    now: z.iso.datetime(),
    today: taskDateSchema,
    decisionRules: decisionRulesSchema.optional(),
    planPrompt: z
      .object({ hideAt: z.iso.datetime() })
      .strict()
      .nullable()
      .optional(),
    holidays: z.array(taskDateSchema),
    tasks: z.array(myDayTaskSchema),
    people: z.array(person),
    inbox: z
      .array(
        z
          .object({
            id: taskIdentifierSchema,
            title: z.string(),
            requester: person,
            fromChairman: z.boolean(),
          })
          .strict(),
      )
      .max(3),
  })
  .strict();

export const myDayDecisionRulesHeader = "x-mahamm-my-day-decision-rules";

export type MyDay = z.infer<typeof myDayDtoSchema>;
export type MyDayTask = z.infer<typeof myDayTaskSchema>;
export type MyDaySection =
  "review" | "overdue" | "today" | "upcoming" | "waiting" | "done";
export const myDaySections: readonly MyDaySection[] = [
  "review",
  "overdue",
  "today",
  "upcoming",
  "waiting",
  "done",
];
const priority = { URGENT: 0, HIGH: 1, NORMAL: 2 };

function dateOrder(a: MyDayTask, b: MyDayTask) {
  return (
    (a.dueDate ?? "").localeCompare(b.dueDate ?? "") ||
    (a.dueTime ?? "23:59").localeCompare(b.dueTime ?? "23:59") ||
    priority[a.priority] - priority[b.priority] ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.id.localeCompare(b.id)
  );
}

/** Each task has one home. Group the same way for server data and pending edits. */
export function groupMyDay(day: MyDay): Record<MyDaySection, MyDayTask[]> {
  const groups: Record<MyDaySection, MyDayTask[]> = {
    review: [],
    overdue: [],
    today: [],
    upcoming: [],
    waiting: [],
    done: [],
  };
  const now = new Date(day.now);
  for (const task of day.tasks) {
    const mine = task.ownerId === day.actor.id;
    if (task.status === "DROPPED") continue;
    if (task.status === "DONE") {
      if (
        mine &&
        task.completedAt &&
        todayInBusinessTz(new Date(task.completedAt)) === day.today
      )
        groups.done.push(task);
      continue;
    }
    if (task.status === "IN_REVIEW" && task.reviewerId === day.actor.id)
      groups.review.push(task);
    else if (!mine && task.requesterId === day.actor.id)
      groups.waiting.push(task);
    else if (mine && task.dueDate) {
      if (
        task.dueDate < day.today ||
        (task.dueDate === day.today &&
          deadlineInstant(task.dueDate, task.dueTime) < now)
      )
        groups.overdue.push(task);
      else if (
        task.status === "IN_PROGRESS" ||
        task.plannedDate === day.today ||
        task.dueDate === day.today
      )
        groups.today.push(task);
      else groups.upcoming.push(task);
    }
  }
  for (const section of myDaySections) groups[section].sort(dateOrder);
  groups.today.sort(
    (a, b) =>
      Number(b.status === "IN_PROGRESS") - Number(a.status === "IN_PROGRESS"),
  );
  groups.done.sort((a, b) =>
    (b.completedAt ?? "").localeCompare(a.completedAt ?? ""),
  );
  return groups;
}
