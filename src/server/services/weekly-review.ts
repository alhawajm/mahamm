import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { canOfferTaskSplit } from "../../lib/task-split";
import {
  addCalendarDays,
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
  endOfWorkWeek,
} from "../../lib/time";
import {
  isWeeklyReviewCandidate,
  weeklyReviewOpenStatuses,
  weeklyReviewPeriod,
  type WeeklyReviewData,
} from "../../lib/weekly-review";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";
import { taskDecisionRevision } from "./task-decision-version";

const owner = {
  select: { id: true, nameEn: true, nameAr: true, active: true },
} satisfies Prisma.TaskSelect["owner"];
const project = {
  select: { id: true, name: true },
} satisfies Prisma.TaskSelect["project"];
const decisionFields = {
  id: true,
  title: true,
  owner,
  project,
  ownerId: true,
  creatorId: true,
  requesterId: true,
  updatedAt: true,
  status: true,
  acceptance: true,
  isPrivate: true,
  dueDate: true,
  dueTime: true,
  rolloverCount: true,
  isBlocked: true,
} satisfies Prisma.TaskSelect;
const candidateFields = {
  ...decisionFields,
  project: { select: { ...project.select, status: true } },
  requester: { select: { active: true } },
} satisfies Prisma.TaskSelect;

type DecisionActions = WeeklyReviewData["decisions"][number]["actions"];

function decisionActions(
  actor: Actor,
  task: Prisma.TaskGetPayload<{ select: typeof candidateFields }>,
  now: Date,
): DecisionActions {
  if (!can(actor, "review.decide", task)) return [];
  const actions: DecisionActions = ["NEW_DATE"];
  if (can(actor, "task.changeOwner", task)) actions.push("HAND_OVER");
  if (canOfferTaskSplit(task, now)) actions.push("SPLIT");
  actions.push("DROP");
  return actions;
}

function weeklyLoad(
  actor: Actor,
  presenting: boolean,
  people: WeeklyReviewData["people"],
  dueTasks: WeeklyReviewData["dueThisWeek"],
): WeeklyReviewData["load"] {
  const total = dueTasks.length;
  if (presenting) return { total, people: [] };

  const roster = new Map(people.map((person) => [person.id, person]));
  const counts = new Map<string, number>();
  for (const { owner } of dueTasks) {
    roster.set(owner.id, owner);
    counts.set(owner.id, (counts.get(owner.id) ?? 0) + 1);
  }
  return {
    total,
    people: [...roster.values()].flatMap((person) =>
      can(actor, "team.counts.read", { userId: person.id })
        ? [{ person, count: counts.get(person.id) ?? 0 }]
        : [],
    ),
  };
}

function sharedReviewTasks(actor: Actor): Prisma.TaskWhereInput {
  return {
    AND: [
      visibleTasksWhere(actor),
      { isPrivate: false, acceptance: "ACCEPTED" },
    ],
  };
}

async function upcomingEvents(
  transaction: Prisma.TransactionClient,
  shared: Prisma.TaskWhereInput,
  today: string,
  through: string,
) {
  const events = await transaction.project.findMany({
    where: {
      status: "ACTIVE",
      type: "EVENT",
      eventDate: {
        gte: calendarDateToStorage(today),
        lte: calendarDateToStorage(through),
      },
    },
    orderBy: [{ eventDate: "asc" }, { id: "asc" }],
    select: { id: true, name: true, eventDate: true },
  });
  if (!events.length) return [];

  const work = await transaction.task.groupBy({
    by: ["projectId", "status"],
    where: {
      AND: [
        shared,
        {
          projectId: { in: events.map(({ id }) => id) },
          status: { not: "DROPPED" },
        },
      ],
    },
    _count: { _all: true },
  });
  return events.flatMap(({ id, name, eventDate }) => {
    if (!eventDate) return [];
    const progress = { done: 0, inProgress: 0, inReview: 0, total: 0 };
    for (const row of work) {
      if (row.projectId !== id) continue;
      progress.total += row._count._all;
      if (row.status === "DONE") progress.done = row._count._all;
      if (row.status === "IN_PROGRESS") progress.inProgress = row._count._all;
      if (row.status === "IN_REVIEW") progress.inReview = row._count._all;
    }
    return [{ id, name, date: calendarDateFromStorage(eventDate), progress }];
  });
}

export function readWeeklyReview(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  clock: Clock,
  presenting = false,
): Promise<WeeklyReviewData> {
  const now = taskInstant(clock);
  const period = weeklyReviewPeriod(now);
  const previousWeekEnd = endOfWorkWeek(period.previousWeekStart);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const shared = sharedReviewTasks(current);
    const openShared = {
      AND: [shared, { status: { in: [...weeklyReviewOpenStatuses] } }],
    } satisfies Prisma.TaskWhereInput;
    const [
      review,
      completed,
      blocked,
      events,
      dueRows,
      candidates,
      people,
      holidays,
    ] = await Promise.all([
      transaction.weeklyReview.findUnique({
        where: { weekStart: calendarDateToStorage(period.weekStart) },
        select: { id: true, startedAt: true, completedAt: true },
      }),
      transaction.task.findMany({
        where: {
          AND: [
            shared,
            {
              status: "DONE",
              completedAt: {
                gte: deadlineInstant(period.previousWeekStart, "00:00"),
                lt: deadlineInstant(
                  addCalendarDays(previousWeekEnd, 1),
                  "00:00",
                ),
              },
            },
          ],
        },
        orderBy: [{ completedAt: "desc" }, { id: "asc" }],
        select: { id: true, title: true, owner, project, completedAt: true },
      }),
      transaction.task.findMany({
        where: {
          AND: [openShared, { isBlocked: true }],
        },
        orderBy: [
          { blockedSince: { sort: "asc", nulls: "last" } },
          { id: "asc" },
        ],
        select: {
          ...decisionFields,
          blockedReason: true,
          blockedSince: true,
          helpers: { select: { userId: true }, orderBy: { userId: "asc" } },
        },
      }),
      upcomingEvents(
        transaction,
        shared,
        period.today,
        period.upcomingEventThrough,
      ),
      transaction.task.findMany({
        where: {
          AND: [
            openShared,
            {
              dueDate: {
                gte: calendarDateToStorage(period.weekStart),
                lte: calendarDateToStorage(period.weekEnd),
              },
            },
          ],
        },
        orderBy: [{ dueDate: "asc" }, { id: "asc" }],
        select: { id: true, title: true, owner, dueDate: true },
      }),
      transaction.task.findMany({
        where: {
          AND: [
            openShared,
            {
              OR: [
                { dueDate: { lte: calendarDateToStorage(period.today) } },
                { rolloverCount: { gt: 0 }, dueDate: { not: null } },
              ],
            },
          ],
        },
        orderBy: [
          { dueDate: "asc" },
          { dueTime: { sort: "asc", nulls: "last" } },
          { id: "asc" },
        ],
        select: candidateFields,
      }),
      transaction.user.findMany({
        where: { active: true },
        select: owner.select,
        orderBy: [{ nameEn: "asc" }, { id: "asc" }],
      }),
      transaction.holiday.findMany({
        select: { date: true },
        orderBy: { date: "asc" },
      }),
    ]);
    const dueThisWeek = dueRows.flatMap((task) =>
      task.dueDate
        ? [{ ...task, dueDate: calendarDateFromStorage(task.dueDate) }]
        : [],
    );
    return {
      actorId: current.id,
      presenting,
      period,
      updatedAt: now.toISOString(),
      review: review && {
        id: review.id,
        startedAt: review.startedAt.toISOString(),
        completedAt: review.completedAt?.toISOString() ?? null,
      },
      completed: completed.map((task) => ({
        ...task,
        completedAt: task.completedAt?.toISOString() ?? null,
      })),
      decisions: candidates.flatMap((task) =>
        task.dueDate && isWeeklyReviewCandidate(task, now)
          ? [
              {
                id: task.id,
                title: task.title,
                owner: task.owner,
                project: task.project && {
                  id: task.project.id,
                  name: task.project.name,
                },
                dueDate: calendarDateFromStorage(task.dueDate),
                rolloverCount: task.rolloverCount,
                revision: taskDecisionRevision(task),
                actions: decisionActions(current, task, now),
              },
            ]
          : [],
      ),
      blocked: blocked.map((task) => ({
        id: task.id,
        title: task.title,
        owner: task.owner,
        project: task.project,
        blockedReason: task.blockedReason,
        blockedSince: task.blockedSince?.toISOString() ?? null,
        revision: taskDecisionRevision(task),
        canAddHelper: can(current, "review.decide", task),
        helperIds: task.helpers.map(({ userId }) => userId),
      })),
      events,
      dueThisWeek,
      people,
      holidays: holidays.map(({ date }) => calendarDateFromStorage(date)),
      load: weeklyLoad(current, presenting, people, dueThisWeek),
      canFinish: !review?.completedAt && can(current, "review.finish"),
    };
  });
}
