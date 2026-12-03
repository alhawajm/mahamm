import type { Prisma } from "../../generated/prisma/client";
import {
  adminThresholdDefaults,
  adminThresholdSettingKeys,
} from "../../lib/admin-thresholds";
import type { Clock } from "../../lib/clock";
import {
  completionHistory,
  type CompletionEvent,
} from "../../lib/completion-history";
import {
  completionMetrics,
  completionPeriods,
} from "../../lib/completion-metrics";
import { decisionThresholdSchema } from "../../lib/needs-decision";
import {
  openTaskMetrics,
  rankNeedsAttention,
} from "../../lib/open-task-metrics";
import { projectMetrics } from "../../lib/project-metrics";
import { taskIdentifierSchema } from "../../lib/tasks";
import { addCalendarDays, calendarDateFromStorage } from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { readReminderContext } from "./reminder-context";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

export const metricOpenStatuses = ["TODO", "IN_PROGRESS", "IN_REVIEW"] as const;
const healthPriority = { OFF_TRACK: 0, AT_RISK: 1, ON_TRACK: 2 } as const;
const completionSelect = {
  id: true,
  ownerId: true,
  dueDate: true,
  dueTime: true,
  startedAt: true,
  completedAt: true,
} satisfies Prisma.TaskSelect;
type CompletionRow = Prisma.TaskGetPayload<{ select: typeof completionSelect }>;

const metricTaskSelect = {
  ...completionSelect,
  projectId: true,
  status: true,
  acceptance: true,
  isPrivate: true,
  isBlocked: true,
  blockedSince: true,
  rolloverCount: true,
  lastActivityAt: true,
} satisfies Prisma.TaskSelect;
type MetricTask = Prisma.TaskGetPayload<{ select: typeof metricTaskSelect }>;
type MetricsActor = Pick<Actor, "id"> | null | undefined;

export function eligibleMetricTasks(
  current: Actor,
  now: Date,
): Prisma.TaskWhereInput {
  return {
    AND: [
      visibleTasksWhere(current),
      { acceptance: "ACCEPTED", createdAt: { lte: now } },
    ],
  };
}

export async function readMetricCompletions(
  transaction: Prisma.TransactionClient,
  rows: readonly CompletionRow[],
  from: Date,
  now: Date,
) {
  const completed = rows.flatMap((row) =>
    row.completedAt && row.completedAt >= from && row.completedAt <= now
      ? [{ ...row, completedAt: row.completedAt }]
      : [],
  );
  if (completed.length === 0) return [];

  // Activity keeps its task ID after deletion. Read history only for the tasks
  // the caller has already authorized in this same transaction.
  const history = await transaction.activity.findMany({
    where: {
      taskId: { in: completed.map(({ id }) => id) },
      createdAt: { gte: from, lte: now },
      OR: [
        { type: "STATUS_CHANGED", data: { path: ["to"], equals: "DONE" } },
        { type: { in: ["DUE_CHANGED", "OWNER_CHANGED"] } },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { taskId: true, type: true, data: true, createdAt: true },
  });
  const byTask = new Map<string, CompletionEvent[]>();
  for (const event of history) {
    if (event.taskId === null) continue;
    const previous = byTask.get(event.taskId);
    if (previous) previous.push(event);
    else byTask.set(event.taskId, [event]);
  }
  return completed.map((task) => ({
    ...completionHistory(task, byTask.get(task.id) ?? []),
    taskId: task.id,
    completedAt: task.completedAt,
    startedAt: task.startedAt,
  }));
}

function measureProjects(
  projects: readonly {
    id: string;
    name: string;
    type: "STANDARD" | "EVENT";
    eventDate: Date | null;
  }[],
  tasks: readonly MetricTask[],
  context: Omit<Parameters<typeof projectMetrics>[1], "eventDate">,
) {
  const byProject = new Map<string, MetricTask[]>();
  for (const task of tasks) {
    if (task.projectId === null) continue;
    const previous = byProject.get(task.projectId);
    if (previous) previous.push(task);
    else byProject.set(task.projectId, [task]);
  }
  return projects.map((project) => {
    const eventDate =
      project.type === "EVENT" && project.eventDate
        ? calendarDateFromStorage(project.eventDate)
        : null;
    const work = (byProject.get(project.id) ?? []).map((task) => ({
      ...task,
      dueDate: task.dueDate ? calendarDateFromStorage(task.dueDate) : null,
    }));
    return {
      ...project,
      eventDate,
      metrics: projectMetrics(work, { ...context, eventDate }),
    };
  });
}

export async function requireOverviewActor(
  transaction: Prisma.TransactionClient,
  actor: MetricsActor,
) {
  const current = await taskActor(transaction, actor);
  if (!can(current, "overview.read")) throw new TaskError("FORBIDDEN");
  return current;
}

export async function readOverviewMetricContext(
  transaction: Prisma.TransactionClient,
  today: string,
) {
  const [reminders, rules] = await Promise.all([
    readReminderContext(transaction, today),
    transaction.setting.findMany({
      where: {
        key: {
          in: [adminThresholdSettingKeys.rollover, "workload.softLimit"],
        },
      },
      select: { key: true, value: true },
    }),
  ]);
  const settings = new Map(rules.map(({ key, value }) => [key, value]));
  return {
    holidays: reminders.holidays,
    thresholds: {
      overdueEscalation: reminders.thresholds.overdueEscalation,
      staleOwner: reminders.thresholds.staleOwner,
      rolloverDecision:
        decisionThresholdSchema.safeParse(
          settings.get(adminThresholdSettingKeys.rollover),
        ).data ?? adminThresholdDefaults.rollover,
      workloadLimit:
        decisionThresholdSchema.safeParse(settings.get("workload.softLimit"))
          .data ?? 6,
    },
  };
}

export async function readOverviewMetricsSnapshot(
  transaction: Prisma.TransactionClient,
  actor: MetricsActor,
  now: Date,
) {
  const { today, historyStartAt } = completionPeriods(now);
  const current = await requireOverviewActor(transaction, actor);

  const [projects, people, { holidays, thresholds }] = await Promise.all([
    transaction.project.findMany({
      where: { status: "ACTIVE", createdAt: { lte: now } },
      select: { id: true, name: true, type: true, eventDate: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
    transaction.user.findMany({
      where: { active: true },
      select: { id: true, nameEn: true, nameAr: true },
      orderBy: [{ nameEn: "asc" }, { id: "asc" }],
    }),
    readOverviewMetricContext(transaction, today),
  ]);
  const tasks = await transaction.task.findMany({
    where: {
      AND: [
        eligibleMetricTasks(current, now),
        {
          OR: [
            { status: { in: [...metricOpenStatuses] } },
            {
              status: "DONE",
              OR: [
                { completedAt: { gte: historyStartAt, lte: now } },
                {
                  projectId: { in: projects.map(({ id }) => id) },
                  OR: [{ completedAt: null }, { completedAt: { lte: now } }],
                },
              ],
            },
          ],
        },
      ],
    },
    orderBy: [
      { dueDate: { sort: "asc", nulls: "last" } },
      { dueTime: { sort: "asc", nulls: "last" } },
      { id: "asc" },
    ],
    select: metricTaskSelect,
  });
  const completions = await readMetricCompletions(
    transaction,
    tasks.filter(({ status }) => status === "DONE"),
    historyStartAt,
    now,
  );
  const completion = completionMetrics(completions, now, holidays);
  const visibleCounts = new Map<string, number>();
  const sharedCounts = new Map<string, number>();
  const open = tasks.flatMap((task) => {
    const metric = openTaskMetrics(task, now, holidays, thresholds);
    if (!metric) return [];
    if (metric.workload) {
      visibleCounts.set(
        task.ownerId,
        (visibleCounts.get(task.ownerId) ?? 0) + 1,
      );
      if (!task.isPrivate)
        sharedCounts.set(
          task.ownerId,
          (sharedCounts.get(task.ownerId) ?? 0) + 1,
        );
    }
    return [{ task, metric }];
  });
  const projectContext = {
    now,
    holidays,
    escalateAfterWD: thresholds.overdueEscalation,
  };
  const projectResults = measureProjects(projects, tasks, projectContext).sort(
    (a, b) =>
      healthPriority[a.metrics.health.status] -
      healthPriority[b.metrics.health.status],
  );
  const eventThrough = addCalendarDays(today, 60);
  const upcomingEvents = projectResults
    .filter(
      ({ eventDate }) =>
        eventDate !== null && eventDate >= today && eventDate <= eventThrough,
    )
    .sort((a, b) => (a.eventDate ?? "").localeCompare(b.eventDate ?? ""));
  const sharedEvents = measureProjects(
    projects.filter(({ type }) => type === "EVENT"),
    tasks.filter(({ isPrivate }) => !isPrivate),
    projectContext,
  );
  const attention = rankNeedsAttention({
    tasks: open,
    workloads: people.map(({ id }) => ({
      ownerId: id,
      count: sharedCounts.get(id) ?? 0,
    })),
    events: sharedEvents.map(({ id, metrics }) => ({
      projectId: id,
      health: metrics.health,
    })),
    thresholds,
  });

  const metrics = {
    today,
    tiles: {
      doneThisWeek: completion.doneThisWeek,
      priorFourWeekAverage: completion.priorFourWeekAverage,
      onTime: completion.onTime,
      lateNow: open.filter(({ metric }) => metric.lateDays !== null).length,
      blockedNow: open.filter(({ task }) => task.isBlocked).length,
    },
    completedByWeek: completion.completedByWeek,
    projects: projectResults,
    upcomingEvents,
    workload: {
      limit: thresholds.workloadLimit,
      people: people
        .map((person) => ({
          ...person,
          count: visibleCounts.get(person.id) ?? 0,
        }))
        .sort((a, b) => b.count - a.count),
    },
    attention,
  };
  return { current, metrics };
}

export function readOverviewMetrics(
  database: TaskDatabase,
  actor: MetricsActor,
  clock: Clock,
) {
  const now = taskInstant(clock);
  return taskTransaction(
    database,
    async (transaction) =>
      (await readOverviewMetricsSnapshot(transaction, actor, now)).metrics,
  );
}

export function readPersonalMetrics(
  database: TaskDatabase,
  actor: MetricsActor,
  subjectId: string,
  clock: Clock,
) {
  const now = taskInstant(clock);
  return taskTransaction(
    database,
    async (transaction) =>
      (await readPersonalMetricsSnapshot(transaction, actor, subjectId, now))
        .metrics,
  );
}

export async function readPersonalMetricsSnapshot(
  transaction: Prisma.TransactionClient,
  actor: MetricsActor,
  subjectId: string,
  now: Date,
) {
  const current = await taskActor(transaction, actor);
  const id = taskIdentifierSchema.safeParse(subjectId);
  if (!id.success || id.data !== subjectId)
    throw new TaskError("INVALID_INPUT");
  if (!can(current, "stats.read", { userId: subjectId }))
    throw new TaskError("FORBIDDEN");
  const subject = await transaction.user.findFirst({
    where: { id: subjectId, active: true },
    select: { id: true, nameEn: true, nameAr: true },
  });
  if (!subject) throw new TaskError("NOT_FOUND");

  const { today, historyStartAt, monthStartAt } = completionPeriods(now);
  const eligible = eligibleMetricTasks(current, now);
  const [rows, monthlyTasks, reminders] = await Promise.all([
    // Shared work can have a different owner now. Attribute past completions
    // after reading the saved owner, while enforcing today's task visibility.
    transaction.task.findMany({
      where: {
        AND: [
          eligible,
          { status: "DONE", completedAt: { gte: historyStartAt, lte: now } },
        ],
      },
      select: completionSelect,
    }),
    transaction.task.findMany({
      where: {
        AND: [eligible, { ownerId: subjectId, rolloverCount: { gt: 0 } }],
      },
      select: { id: true },
    }),
    readReminderContext(transaction, today),
  ]);
  const [completed, rollovers] = await Promise.all([
    readMetricCompletions(transaction, rows, historyStartAt, now),
    transaction.activity.groupBy({
      by: ["taskId"],
      where: {
        taskId: { in: monthlyTasks.map(({ id }) => id) },
        type: "ROLLED_OVER",
        createdAt: { gte: monthStartAt, lte: now },
      },
      _count: { _all: true },
    }),
  ]);
  const metrics = completionMetrics(
    completed.filter(({ ownerId }) => ownerId === subjectId),
    now,
    reminders.holidays,
  );
  return {
    current,
    subject,
    metrics: {
      subjectId,
      today,
      ...metrics,
      rolloversThisMonth: rollovers.reduce(
        (total, row) => total + row._count._all,
        0,
      ),
      tasksRolledOverMoreThanOnce: rollovers.filter(
        (row) => row._count._all > 1,
      ).length,
    },
  };
}
