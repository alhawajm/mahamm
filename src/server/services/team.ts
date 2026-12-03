import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { taskIdentifierSchema } from "../../lib/tasks";
import {
  countTeamWork,
  isOpenTeamTask,
  sortTeamCards,
  type TeamDirectoryDto,
  type TeamNowTask,
  type TeamPersonDto,
  type TeamTask,
} from "../../lib/team";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const names = { nameEn: true, nameAr: true } as const;
const personFields = {
  id: true,
  ...names,
  department: { select: names },
} satisfies Prisma.UserSelect;
const taskFields = {
  id: true,
  title: true,
  status: true,
  priority: true,
  dueDate: true,
  dueTime: true,
  isBlocked: true,
  ownerId: true,
  plannedDate: true,
  completedAt: true,
  startedAt: true,
  project: { select: { id: true, name: true } },
} satisfies Prisma.TaskSelect;
const openStatus = {
  notIn: ["DONE", "DROPPED"],
} satisfies Prisma.EnumTaskStatusFilter;
type Row = Prisma.TaskGetPayload<{ select: typeof taskFields }>;

function ensureTeamAccess(actor: Actor) {
  if (!can(actor, "team.read")) throw new TaskError("FORBIDDEN");
}

function canReadCounts(actor: Actor, userId: string) {
  return can(actor, "team.counts.read", { userId });
}

function allowedWeek(today: string) {
  const start = startOfWorkWeek(today);
  return { first: today > start ? today : start, last: endOfWorkWeek(today) };
}

async function readTeamRows(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  owners: readonly string[],
  countOwners: readonly string[],
  today: string,
  includeSections = false,
): Promise<Row[]> {
  const date = calendarDateToStorage(today);
  const week = allowedWeek(today);
  const matching: Prisma.TaskWhereInput[] = [{ status: "IN_PROGRESS" }];
  if (includeSections)
    matching.push(
      { plannedDate: date },
      {
        status: openStatus,
        dueDate: {
          gte: calendarDateToStorage(week.first),
          lte: calendarDateToStorage(week.last),
        },
      },
    );
  if (countOwners.length)
    matching.push({
      ownerId: { in: [...countOwners] },
      OR: [
        { plannedDate: date },
        {
          status: openStatus,
          OR: [{ isBlocked: true }, { dueDate: { lte: date } }],
        },
      ],
    });
  const rows = await transaction.task.findMany({
    where: {
      AND: [
        visibleTasksWhere(actor),
        {
          ownerId: { in: [...owners] },
          isPrivate: false,
          acceptance: "ACCEPTED",
        },
        { OR: matching },
      ],
    },
    select: taskFields,
    orderBy: [
      { dueDate: { sort: "asc", nulls: "last" } },
      { dueTime: { sort: "asc", nulls: "last" } },
      { id: "asc" },
    ],
  });
  const plannedIds = rows.flatMap(({ id, plannedDate }) =>
    plannedDate?.getTime() === date.getTime() ? [id] : [],
  );
  if (!plannedIds.length) return rows;

  // A declaration belongs to the owner who made it. Legacy rows can lack an audit entry.
  const declarations = await transaction.activity.findMany({
    where: {
      taskId: { in: plannedIds },
      type: "PLANNED",
      data: { path: ["date"], equals: today },
    },
    select: { taskId: true, actorId: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    distinct: ["taskId"],
  });
  const declaredBy = new Map(
    declarations.map(({ taskId, actorId }) => [taskId, actorId]),
  );
  return rows.map((row) =>
    declaredBy.has(row.id) && declaredBy.get(row.id) !== row.ownerId
      ? { ...row, plannedDate: null }
      : row,
  );
}

async function currentProgressSince(
  transaction: Prisma.TransactionClient,
  rows: readonly Row[],
  now: Date,
) {
  const ids = rows.flatMap(({ id, status }) =>
    status === "IN_PROGRESS" ? [id] : [],
  );
  if (!ids.length) return new Map<string, Date>();
  const events = await transaction.activity.groupBy({
    by: ["taskId"],
    where: {
      taskId: { in: ids },
      type: "STATUS_CHANGED",
      createdAt: { lte: now },
      data: { path: ["to"], equals: "IN_PROGRESS" },
    },
    _max: { createdAt: true },
  });
  const since = new Map<string, Date>();
  for (const event of events)
    if (event.taskId && event._max.createdAt)
      since.set(event.taskId, event._max.createdAt);
  return since;
}

function taskSummary(row: Row): TeamTask {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    priority: row.priority,
    dueDate: row.dueDate ? calendarDateFromStorage(row.dueDate) : null,
    dueTime: row.dueTime,
    isBlocked: row.isBlocked,
    project: row.project,
  };
}

function teamWork(
  rows: readonly Row[],
  now: Date,
  today: string,
  since: ReadonlyMap<string, Date>,
) {
  const inProgress: TeamNowTask[] = [];
  const todayTasks: TeamTask[] = [];
  const weekTasks: TeamTask[] = [];
  const week = allowedWeek(today);
  // Current work takes precedence, including any task also declared in today's plan.
  for (const row of rows) {
    const task = taskSummary(row);
    const plannedToday = Boolean(
      row.plannedDate && calendarDateFromStorage(row.plannedDate) === today,
    );
    if (row.status === "IN_PROGRESS") {
      const started = since.get(row.id) ?? row.startedAt;
      inProgress.push({
        ...task,
        status: "IN_PROGRESS",
        plannedToday,
        since: started && started <= now ? started.toISOString() : null,
      });
    } else if (plannedToday) todayTasks.push(task);
    else if (
      isOpenTeamTask(row.status) &&
      task.dueDate &&
      task.dueDate >= week.first &&
      task.dueDate <= week.last
    )
      weekTasks.push(task);
  }
  return { inProgress, todayTasks, weekTasks };
}

function teamCounts(rows: readonly Row[], now: Date) {
  return countTeamWork(
    rows.map((row) => ({
      status: row.status,
      isBlocked: row.isBlocked,
      dueTime: row.dueTime,
      dueDate: row.dueDate ? calendarDateFromStorage(row.dueDate) : null,
      plannedDate: row.plannedDate
        ? calendarDateFromStorage(row.plannedDate)
        : null,
      completedAt: row.completedAt,
    })),
    now,
  );
}

export async function listTeam(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  clock: Clock,
): Promise<TeamDirectoryDto> {
  const now = taskInstant(clock);
  const today = todayInBusinessTz(now);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    ensureTeamAccess(current);
    const people = await transaction.user.findMany({
      where: { active: true },
      select: { ...personFields, locale: true },
    });
    const profile = people.find(({ id }) => id === current.id);
    if (!profile) throw new TaskError("FORBIDDEN");
    const ids = people.map(({ id }) => id);
    const countOwners = new Set(ids.filter((id) => canReadCounts(current, id)));
    const tasks = await readTeamRows(
      transaction,
      current,
      ids,
      [...countOwners],
      today,
    );
    const since = await currentProgressSince(transaction, tasks, now);
    const byOwner = Map.groupBy(tasks, ({ ownerId }) => ownerId);
    const cards = people.map(({ id, nameEn, nameAr, department }) => {
      const rows = byOwner.get(id) ?? [];
      return {
        id,
        nameEn,
        nameAr,
        department,
        counts: countOwners.has(id) ? teamCounts(rows, now) : null,
        inProgress: teamWork(rows, now, today, since).inProgress,
      };
    });
    return {
      actorId: current.id,
      now: now.toISOString(),
      today,
      people: sortTeamCards(
        cards,
        profile.locale,
        [...countOwners].some((id) => id !== current.id),
      ),
    };
  });
}

export async function getTeamPerson(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  userId: string,
  clock: Clock,
): Promise<TeamPersonDto> {
  const now = taskInstant(clock);
  const today = todayInBusinessTz(now);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    ensureTeamAccess(current);
    const id = taskIdentifierSchema.safeParse(userId);
    if (!id.success || id.data !== userId) throw new TaskError("NOT_FOUND");
    const person = await transaction.user.findFirst({
      where: { id: id.data, active: true },
      select: personFields,
    });
    if (!person) throw new TaskError("NOT_FOUND");
    const tasks = await readTeamRows(
      transaction,
      current,
      [person.id],
      [],
      today,
      true,
    );
    const since = await currentProgressSince(transaction, tasks, now);
    return {
      actorId: current.id,
      now: now.toISOString(),
      today,
      person,
      canReadStats: can(current, "stats.read", { userId: person.id }),
      ...teamWork(tasks, now, today, since),
    };
  });
}
