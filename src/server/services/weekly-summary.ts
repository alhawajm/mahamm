import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import {
  addCalendarDays,
  calendarDateFromStorage,
  calendarDateToStorage,
  calendarWeekday,
  deadlineInstant,
  startOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";
import {
  weeklySummaryDecisionActionSchema,
  weeklySummaryWeekSchema,
  type WeeklySummary,
} from "../../lib/weekly-summary";
import {
  presentWeeklySummary,
  weeklySummarySnapshotSchema,
  type PublishedSummary,
} from "../../lib/weekly-summary-snapshot";
import { visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  metricOpenStatuses,
  readMetricCompletions,
  readOverviewMetricContext,
  requireOverviewActor,
} from "./metrics";
import {
  TaskError,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const shared = { isPrivate: false, acceptance: "ACCEPTED" } as const;
const decisionData = z.object({ action: weeklySummaryDecisionActionSchema });
const snapshotTaskSelect = {
  id: true,
  ownerId: true,
  projectId: true,
  status: true,
  dueDate: true,
  dueTime: true,
  isBlocked: true,
  blockedSince: true,
  lastActivityAt: true,
  rolloverCount: true,
  startedAt: true,
  completedAt: true,
} satisfies Prisma.TaskSelect;

async function captureDecisions(
  transaction: Prisma.TransactionClient,
  weekStart: string,
  completedAt: Date,
) {
  const activities = await transaction.activity.findMany({
    where: {
      type: "DECIDED_IN_REVIEW",
      taskId: { not: null },
      data: { path: ["weekStart"], equals: weekStart },
      createdAt: { lte: completedAt },
    },
    select: { id: true, taskId: true, data: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const decisions = activities.flatMap(({ id, taskId, data }) => {
    const action = decisionData.safeParse(data);
    return taskId && action.success
      ? [{ id, taskId, action: action.data.action }]
      : [];
  });
  if (decisions.length === 0) return [];
  const tasks = await transaction.task.findMany({
    where: { ...shared, id: { in: decisions.map(({ taskId }) => taskId) } },
    select: { id: true },
  });
  const sharedIds = new Set(tasks.map(({ id }) => id));
  return decisions.filter(({ taskId }) => sharedIds.has(taskId));
}

/** Capture initial shared task facts inside the publication transaction. */
export async function captureWeeklySummary(
  transaction: Prisma.TransactionClient,
  weekStart: string,
  now: Date,
  reviewCompletedAt: Date | null,
): Promise<Prisma.InputJsonValue> {
  const from = deadlineInstant(addCalendarDays(weekStart, -35), "00:00");
  const before = deadlineInstant(weekStart, "00:00");
  const [events, people, context, decisions] = await Promise.all([
    transaction.project.findMany({
      where: { status: "ACTIVE", type: "EVENT", createdAt: { lte: now } },
      select: { id: true, eventDate: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    transaction.user.findMany({
      where: { active: true },
      select: { id: true },
      orderBy: [{ nameEn: "asc" }, { id: "asc" }],
    }),
    readOverviewMetricContext(transaction, todayInBusinessTz(now)),
    reviewCompletedAt
      ? captureDecisions(transaction, weekStart, reviewCompletedAt)
      : null,
  ]);
  const eventIds = new Set(events.map(({ id }) => id));
  const tasks = await transaction.task.findMany({
    where: {
      ...shared,
      createdAt: { lte: now },
      OR: [
        { status: { in: [...metricOpenStatuses] } },
        {
          status: "DONE",
          OR: [
            { completedAt: { gte: from, lt: before, lte: now } },
            {
              projectId: { in: [...eventIds] },
              OR: [{ completedAt: null }, { completedAt: { lte: now } }],
            },
          ],
        },
      ],
    },
    select: snapshotTaskSelect,
    orderBy: [
      { dueDate: { sort: "asc", nulls: "last" } },
      { dueTime: { sort: "asc", nulls: "last" } },
      { id: "asc" },
    ],
  });
  const completed = tasks.filter(
    ({ status, completedAt }) =>
      status === "DONE" && completedAt && completedAt < before,
  );
  const projectByTask = new Map(
    completed.map(({ id, projectId }) => [id, projectId]),
  );
  const history = await readMetricCompletions(
    transaction,
    completed,
    from,
    now,
  );
  const completions = history.flatMap(({ taskId, deadlineAt, completedAt }) => {
    const date = todayInBusinessTz(completedAt);
    return calendarWeekday(date) <= 4
      ? [
          {
            taskId,
            projectId: projectByTask.get(taskId) ?? null,
            weekStart: startOfWorkWeek(date),
            onTime: deadlineAt !== null && completedAt <= deadlineAt,
          },
        ]
      : [];
  });

  return weeklySummarySnapshotSchema.parse({
    version: 1,
    thresholds: context.thresholds,
    holidays: [...context.holidays],
    people: people.map(({ id }) => id),
    events: events.map(({ id, eventDate }) => ({
      id,
      date: eventDate ? calendarDateFromStorage(eventDate) : null,
    })),
    tasks: tasks
      .filter(
        ({ status, projectId }) =>
          status !== "DONE" || (projectId !== null && eventIds.has(projectId)),
      )
      .map((task) => ({
        id: task.id,
        ownerId: task.ownerId,
        projectId: task.projectId,
        status: task.status,
        dueDate: task.dueDate ? calendarDateFromStorage(task.dueDate) : null,
        dueTime: task.dueTime,
        isBlocked: task.isBlocked,
        blockedSince: task.blockedSince?.toISOString() ?? null,
        lastActivityAt: task.lastActivityAt.toISOString(),
        rolloverCount: task.rolloverCount,
      })),
    completions,
    decisions,
  });
}

function readSnapshot(row: {
  weekStart: Date;
  publishedAt: Date;
  snapshot: Prisma.JsonValue;
}): PublishedSummary {
  return {
    weekStart: calendarDateFromStorage(row.weekStart),
    publishedAt: row.publishedAt,
    snapshot: weeklySummarySnapshotSchema.parse(row.snapshot),
  };
}

export function readWeeklySummary(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null | undefined,
  weekStart: string | null,
): Promise<WeeklySummary> {
  return taskTransaction(database, async (transaction) => {
    const current = await requireOverviewActor(transaction, actor);
    if (
      weekStart !== null &&
      !weeklySummaryWeekSchema.safeParse(weekStart).success
    )
      throw new TaskError("INVALID_INPUT");
    const row = weekStart
      ? await transaction.weeklySummary.findUnique({
          where: { weekStart: calendarDateToStorage(weekStart) },
        })
      : await transaction.weeklySummary.findFirst({
          orderBy: { weekStart: "desc" },
        });
    if (!row) return { actorId: current.id, report: null };
    const published = readSnapshot(row);
    const { snapshot } = published;
    const previousRow = await transaction.weeklySummary.findUnique({
      where: {
        weekStart: calendarDateToStorage(
          addCalendarDays(published.weekStart, -7),
        ),
      },
    });
    const previous = previousRow ? readSnapshot(previousRow) : null;
    const taskIds = new Set([
      ...snapshot.tasks.map(({ id }) => id),
      ...snapshot.completions.map(({ taskId }) => taskId),
      ...(snapshot.decisions ?? []).map(({ taskId }) => taskId),
      ...(previous?.snapshot.tasks ?? []).map(({ id }) => id),
    ]);
    const projectIds = new Set([
      ...snapshot.events.map(({ id }) => id),
      ...snapshot.completions.flatMap(({ projectId }) => projectId ?? []),
    ]);
    const [tasks, projects, people] = await Promise.all([
      transaction.task.findMany({
        where: {
          AND: [
            visibleTasksWhere(current),
            { ...shared, id: { in: [...taskIds] } },
          ],
        },
        select: { id: true, title: true },
      }),
      transaction.project.findMany({
        where: { id: { in: [...projectIds] } },
        select: { id: true, name: true },
      }),
      transaction.user.findMany({
        where: { id: { in: snapshot.people }, active: true },
        select: { id: true, nameEn: true, nameAr: true },
      }),
    ]);
    return {
      actorId: current.id,
      report: presentWeeklySummary(published, previous, {
        titles: new Map(tasks.map(({ id, title }) => [id, title])),
        names: new Map(projects.map(({ id, name }) => [id, name])),
        people: new Map(people.map(({ id, ...person }) => [id, person])),
      }),
    };
  });
}
