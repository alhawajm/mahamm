import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  addCalendarDays,
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
  endOfWorkWeek,
} from "../../lib/time";
import {
  weeklyReviewPeriod,
  type WeeklyReviewData,
} from "../../lib/weekly-review";
import { visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const openStatuses = ["TODO", "IN_PROGRESS", "IN_REVIEW"] as const;
const owner = {
  select: { id: true, nameEn: true, nameAr: true, active: true },
} satisfies Prisma.TaskSelect["owner"];
const project = {
  select: { id: true, name: true },
} satisfies Prisma.TaskSelect["project"];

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
): Promise<WeeklyReviewData> {
  const now = taskInstant(clock);
  const period = weeklyReviewPeriod(now);
  const previousWeekEnd = endOfWorkWeek(period.previousWeekStart);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const shared = sharedReviewTasks(current);
    const [review, completed, blocked, events, dueThisWeek] = await Promise.all(
      [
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
            AND: [
              shared,
              { status: { in: [...openStatuses] }, isBlocked: true },
            ],
          },
          orderBy: [
            { blockedSince: { sort: "asc", nulls: "last" } },
            { id: "asc" },
          ],
          select: {
            id: true,
            title: true,
            owner,
            project,
            blockedReason: true,
            blockedSince: true,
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
              shared,
              {
                status: { in: [...openStatuses] },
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
      ],
    );
    return {
      actorId: current.id,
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
      blocked: blocked.map((task) => ({
        ...task,
        blockedSince: task.blockedSince?.toISOString() ?? null,
      })),
      events,
      dueThisWeek: dueThisWeek.flatMap((task) =>
        task.dueDate
          ? [{ ...task, dueDate: calendarDateFromStorage(task.dueDate) }]
          : [],
      ),
    };
  });
}
