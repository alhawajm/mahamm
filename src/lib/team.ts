import { z } from "zod";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";
import { deadlineInstant, todayInBusinessTz } from "./time";

const id = taskIdentifierSchema;
export const teamStatsCapabilityHeader = "x-mahamm-team-stats";
const instant = z.iso.datetime();
const names = { nameEn: z.string(), nameAr: z.string().nullable() };
const person = z
  .object({ id, ...names, department: z.object(names).strict().nullable() })
  .strict();
const count = z.number().int().nonnegative();
const counts = z
  .object({ planned: count, done: count, blocked: count, overdue: count })
  .strict();
const task = taskDtoSchema
  .pick({
    id: true,
    title: true,
    status: true,
    priority: true,
    dueDate: true,
    dueTime: true,
    isBlocked: true,
  })
  .extend({
    project: z.object({ id, name: z.string() }).strict().nullable(),
  })
  .strict();
const nowTask = task
  .extend({
    status: z.literal("IN_PROGRESS"),
    since: instant.nullable(),
    plannedToday: z.boolean(),
  })
  .strict();
const card = person
  .extend({ counts: counts.nullable(), inProgress: z.array(nowTask) })
  .strict();
const readContext = { actorId: id, now: instant, today: taskDateSchema };

export const teamDirectoryDtoSchema = z
  .object({ ...readContext, people: z.array(card) })
  .strict();
export const teamPersonDtoSchema = z
  .object({
    ...readContext,
    person,
    canReadStats: z.boolean().default(false),
    inProgress: z.array(nowTask),
    todayTasks: z.array(task),
    weekTasks: z.array(task),
  })
  .strict();

export type TeamPerson = z.infer<typeof person>;
export type TeamCounts = z.infer<typeof counts>;
export type TeamTask = z.infer<typeof task>;
export type TeamNowTask = z.infer<typeof nowTask>;
export type TeamCard = z.infer<typeof card>;
export type TeamDirectoryDto = z.infer<typeof teamDirectoryDtoSchema>;
export type TeamPersonDto = z.infer<typeof teamPersonDtoSchema>;

export function isOpenTeamTask(status: TeamTask["status"]): boolean {
  return status !== "DONE" && status !== "DROPPED";
}

export function isTeamTaskOverdue(
  task: Pick<TeamTask, "status" | "dueDate" | "dueTime">,
  today: string,
  now: Date,
): boolean {
  if (!isOpenTeamTask(task.status) || task.dueDate === null) return false;
  if (task.dueDate !== today) return task.dueDate < today;
  return deadlineInstant(task.dueDate, task.dueTime) < now;
}

type CountableWork = Pick<
  TeamTask,
  "status" | "dueDate" | "dueTime" | "isBlocked"
> & {
  plannedDate: string | null;
  completedAt: Date | null;
};

export function countTeamWork(
  tasks: readonly CountableWork[],
  now: Date,
): TeamCounts {
  const today = todayInBusinessTz(now);
  const result: TeamCounts = { planned: 0, done: 0, blocked: 0, overdue: 0 };
  for (const task of tasks) {
    if (task.plannedDate === today) {
      result.planned++;
      if (
        task.status === "DONE" &&
        task.completedAt &&
        todayInBusinessTz(task.completedAt) === today
      )
        result.done++;
    }
    if (isOpenTeamTask(task.status)) {
      if (task.isBlocked) result.blocked++;
      if (isTeamTaskOverdue(task, today, now)) result.overdue++;
    }
  }
  return result;
}

export function sortTeamCards(
  cards: readonly TeamCard[],
  locale: "en" | "ar",
  blockedFirst: boolean,
): TeamCard[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  const name = (card: TeamCard) =>
    locale === "ar" ? card.nameAr?.trim() || card.nameEn : card.nameEn;
  const hasBlocked = (card: TeamCard) => Number(Boolean(card.counts?.blocked));
  return [...cards].sort(
    (a, b) =>
      (blockedFirst ? hasBlocked(b) - hasBlocked(a) : 0) ||
      collator.compare(name(a), name(b)) ||
      a.id.localeCompare(b.id),
  );
}
