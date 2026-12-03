import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { completionPeriods } from "../../lib/completion-metrics";
import { overviewAttentionLimit } from "../../lib/overview-attention";
import type {
  OverviewDashboardData,
  OverviewSupplementalAttention,
  OverviewTile,
  OverviewTileData,
} from "../../lib/overview-dashboard";
import {
  addCalendarDays,
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
  endOfWorkWeek,
} from "../../lib/time";
import type { Actor } from "../auth/permissions";
import {
  eligibleMetricTasks,
  metricOpenStatuses,
  readMetricCompletions,
  readOverviewMetricsSnapshot,
  requireOverviewActor,
} from "./metrics";
import {
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

type OverviewActor = Pick<Actor, "id"> | null | undefined;

const taskLinkSelect = {
  id: true,
  title: true,
  owner: { select: { id: true, nameEn: true, nameAr: true, active: true } },
  project: { select: { id: true, name: true } },
} satisfies Prisma.TaskSelect;
const tileTaskSelect = {
  ...taskLinkSelect,
  ownerId: true,
  status: true,
  dueDate: true,
  dueTime: true,
  completedAt: true,
  startedAt: true,
} satisfies Prisma.TaskSelect;
type TileTask = Prisma.TaskGetPayload<{ select: typeof tileTaskSelect }>;

export function readOverviewDashboard(
  database: TaskDatabase,
  actor: OverviewActor,
  clock: Clock,
): Promise<OverviewDashboardData> {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const { current, metrics } = await readOverviewMetricsSnapshot(
      transaction,
      actor,
      now,
    );
    const { attention, ...summary } = metrics;
    // The established attention endpoint still supplies escalated rows and their decision controls.
    const supplemental = attention
      .filter((row) => row.kind !== "ESCALATED")
      .slice(0, overviewAttentionLimit);
    const taskIds = supplemental.flatMap((row) =>
      row.kind === "ROLLOVER" || row.kind === "BLOCKED" ? [row.taskId] : [],
    );
    const taskLinks = taskIds.length
      ? await transaction.task.findMany({
          where: {
            AND: [
              eligibleMetricTasks(current, now),
              {
                id: { in: taskIds },
                isPrivate: false,
                status: { in: [...metricOpenStatuses] },
              },
            ],
          },
          select: taskLinkSelect,
        })
      : [];
    const tasks = new Map(taskLinks.map((task) => [task.id, task]));
    const projects = new Map(
      metrics.projects.map(({ id, name }) => [id, { id, name }]),
    );
    const people = new Map(
      metrics.workload.people.map(({ id, nameEn, nameAr }) => [
        id,
        { id, nameEn, nameAr, active: true },
      ]),
    );
    const supplementalAttention = supplemental.flatMap(
      (row): OverviewSupplementalAttention[] => {
        if (row.kind === "EVENT") {
          const project = projects.get(row.projectId);
          return project
            ? [{ kind: row.kind, project, health: row.health }]
            : [];
        }
        if (row.kind === "WORKLOAD") {
          const person = people.get(row.ownerId);
          return person ? [{ kind: row.kind, person, count: row.count }] : [];
        }
        const task = tasks.get(row.taskId);
        if (!task) return [];
        return row.kind === "BLOCKED"
          ? [{ kind: row.kind, task, blockedDays: row.blockedDays }]
          : [{ kind: row.kind, task, rolloverCount: row.rolloverCount }];
      },
    );

    return {
      ...summary,
      actorId: current.id,
      updatedAt: now.toISOString(),
      supplementalAttention,
    };
  });
}

function tileTask(
  task: TileTask,
  deadlineAt: Date | null = null,
  onTime: OverviewTileData["tasks"][number]["onTime"] = null,
): OverviewTileData["tasks"][number] {
  return {
    id: task.id,
    title: task.title,
    owner: task.owner,
    project: task.project,
    status: task.status,
    dueDate: task.dueDate ? calendarDateFromStorage(task.dueDate) : null,
    dueTime: task.dueTime,
    completedAt: task.completedAt?.toISOString() ?? null,
    deadlineAt: deadlineAt?.toISOString() ?? null,
    onTime,
  };
}

async function readCompletedTile(
  transaction: Prisma.TransactionClient,
  base: Prisma.TaskWhereInput,
  tile: "done" | "onTime",
  now: Date,
) {
  const period = completionPeriods(now);
  const weeks =
    tile === "done" ? [period.weekStart] : period.historyWeekStarts.slice(-4);
  const windows = weeks.map((start) => ({
    completedAt: {
      gte: deadlineInstant(start, "00:00"),
      lt: deadlineInstant(addCalendarDays(endOfWorkWeek(start), 1), "00:00"),
    },
  }));
  const rows = await transaction.task.findMany({
    where: {
      AND: [base, { status: "DONE", completedAt: { lte: now }, OR: windows }],
    },
    orderBy: [{ completedAt: "desc" }, { id: "asc" }],
    select: tileTaskSelect,
  });
  if (tile === "done") return rows.map((task) => tileTask(task));

  const completions = await readMetricCompletions(
    transaction,
    rows,
    windows[0].completedAt.gte,
    now,
  );
  const details = new Map(
    completions.map((completion) => [completion.taskId, completion]),
  );
  return rows.map((task) => {
    const completion = details.get(task.id);
    if (!completion?.deadlineAt) return tileTask(task, null, "UNKNOWN");
    const { completedAt, deadlineAt } = completion;
    return tileTask(
      task,
      deadlineAt,
      completedAt <= deadlineAt ? "ON_TIME" : "LATE",
    );
  });
}

async function readOpenTile(
  transaction: Prisma.TransactionClient,
  base: Prisma.TaskWhereInput,
  tile: "late" | "blocked",
  today: string,
  now: Date,
) {
  const candidate =
    tile === "late"
      ? { dueDate: { lte: calendarDateToStorage(today) } }
      : { isBlocked: true };
  const rows = await transaction.task.findMany({
    where: {
      AND: [base, { status: { in: [...metricOpenStatuses] }, ...candidate }],
    },
    orderBy: [
      { dueDate: { sort: "asc", nulls: "last" } },
      { dueTime: { sort: "asc", nulls: "last" } },
      { id: "asc" },
    ],
    select: tileTaskSelect,
  });
  return rows.flatMap((task) => {
    const row = tileTask(task);
    if (
      tile === "blocked" ||
      (row.dueDate && deadlineInstant(row.dueDate, row.dueTime) < now)
    )
      return [row];
    return [];
  });
}

export function readOverviewTile(
  database: TaskDatabase,
  actor: OverviewActor,
  tile: OverviewTile,
  clock: Clock,
): Promise<OverviewTileData> {
  const now = taskInstant(clock);
  const { today } = completionPeriods(now);
  return taskTransaction(database, async (transaction) => {
    const current = await requireOverviewActor(transaction, actor);
    const base = eligibleMetricTasks(current, now);
    const tasks =
      tile === "done" || tile === "onTime"
        ? await readCompletedTile(transaction, base, tile, now)
        : await readOpenTile(transaction, base, tile, today, now);
    return {
      actorId: current.id,
      today,
      updatedAt: now.toISOString(),
      tile,
      tasks,
    };
  });
}
