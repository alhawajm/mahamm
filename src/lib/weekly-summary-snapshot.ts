import { z } from "zod";
import { openTaskMetrics, rankNeedsAttention } from "./open-task-metrics";
import { projectMetrics } from "./project-metrics";
import { taskDateSchema, taskDtoSchema, taskIdentifierSchema } from "./tasks";
import {
  addCalendarDays,
  calendarDateToStorage,
  todayInBusinessTz,
} from "./time";
import {
  weeklySummaryAttentionLimit,
  weeklySummaryDecisionActionSchema,
  weeklySummaryHighlightLimit,
  weeklySummaryWeekSchema,
  type WeeklySummary,
} from "./weekly-summary";

const id = taskIdentifierSchema;
const count = z.number().int().nonnegative();
const task = taskDtoSchema.pick({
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
});

// Persist facts without names or text. Current task visibility is applied to
// every contributor before ranking items or calculating any totals.
export const weeklySummarySnapshotSchema = z.strictObject({
  version: z.literal(1),
  thresholds: z.strictObject({
    overdueEscalation: count,
    staleOwner: count,
    rolloverDecision: count,
    workloadLimit: count,
  }),
  holidays: z.array(taskDateSchema),
  people: z.array(id),
  events: z.array(z.strictObject({ id, date: taskDateSchema.nullable() })),
  tasks: z.array(task),
  completions: z.array(
    z.strictObject({
      taskId: id,
      projectId: id.nullable(),
      weekStart: weeklySummaryWeekSchema,
      onTime: z.boolean(),
    }),
  ),
  decisions: z
    .array(
      z.strictObject({
        id,
        taskId: id,
        action: weeklySummaryDecisionActionSchema,
      }),
    )
    .nullable(),
});

type Snapshot = z.infer<typeof weeklySummarySnapshotSchema>;
type Report = NonNullable<WeeklySummary["report"]>;
export interface PublishedSummary {
  weekStart: string;
  publishedAt: Date;
  snapshot: Snapshot;
}

function sharedMetrics(
  { publishedAt, snapshot }: PublishedSummary,
  titles: ReadonlyMap<string, string>,
) {
  const tasks = snapshot.tasks.filter(({ id }) => titles.has(id));
  const holidays = new Set(snapshot.holidays);
  const open = tasks.flatMap((task) => {
    const work = {
      ...task,
      acceptance: "ACCEPTED" as const,
      isPrivate: false,
      dueDate: task.dueDate ? calendarDateToStorage(task.dueDate) : null,
      blockedSince: task.blockedSince ? new Date(task.blockedSince) : null,
      lastActivityAt: new Date(task.lastActivityAt),
    };
    const metric = openTaskMetrics(
      work,
      publishedAt,
      holidays,
      snapshot.thresholds,
    );
    return metric ? [{ task: work, metric }] : [];
  });
  return {
    tasks,
    holidays,
    open,
    late: open.filter(({ metric }) => metric.lateDays !== null).length,
    blocked: open.filter(({ task }) => task.isBlocked).length,
  };
}

export function presentWeeklySummary(
  published: PublishedSummary,
  previous: PublishedSummary | null,
  {
    titles,
    names,
    people,
  }: {
    titles: ReadonlyMap<string, string>;
    names: ReadonlyMap<string, string>;
    people: ReadonlyMap<string, { nameEn: string; nameAr: string | null }>;
  },
): Report {
  const { weekStart, publishedAt, snapshot } = published;
  const { tasks, holidays, open, late, blocked } = sharedMetrics(
    published,
    titles,
  );
  const previousOpen = previous ? sharedMetrics(previous, titles) : null;
  const from = addCalendarDays(weekStart, -7);
  const through = addCalendarDays(from, 4);
  const priorWeek = addCalendarDays(from, -7);
  const completions = snapshot.completions.filter(({ taskId }) =>
    titles.has(taskId),
  );
  const done = completions.filter(({ weekStart }) => weekStart === from);
  const previousDone = completions.filter(
    ({ weekStart }) => weekStart === priorWeek,
  ).length;
  function onTimeRate(end: string) {
    const start = addCalendarDays(end, -28);
    const rows = completions.filter(
      ({ weekStart }) => weekStart >= start && weekStart < end,
    );
    return rows.length
      ? Math.round(
          (100 * rows.filter(({ onTime }) => onTime).length) / rows.length,
        )
      : null;
  }
  const onTime = onTimeRate(weekStart);
  const previousOnTime = onTimeRate(from);

  const tasksByProject = new Map<string, (typeof tasks)[number][]>();
  for (const task of tasks) {
    if (task.projectId === null) continue;
    const members = tasksByProject.get(task.projectId);
    if (members) members.push(task);
    else tasksByProject.set(task.projectId, [task]);
  }
  const events = snapshot.events.flatMap(({ id, date }) => {
    const name = names.get(id);
    if (name === undefined) return [];
    const work = (tasksByProject.get(id) ?? []).map((task) => ({
      ...task,
      acceptance: "ACCEPTED" as const,
    }));
    const { progress, health } = projectMetrics(work, {
      now: publishedAt,
      holidays,
      eventDate: date,
      escalateAfterWD: snapshot.thresholds.overdueEscalation,
    });
    return [{ id, name, date, progress, health }];
  });

  const counts = new Map<string, number>();
  for (const { task, metric } of open) {
    if (metric.workload)
      counts.set(task.ownerId, (counts.get(task.ownerId) ?? 0) + 1);
  }
  const ranked = rankNeedsAttention({
    tasks: open,
    workloads: snapshot.people
      .filter((id) => people.has(id))
      .map((ownerId) => ({ ownerId, count: counts.get(ownerId) ?? 0 })),
    events: events.map(({ id, health }) => ({ projectId: id, health })),
    thresholds: snapshot.thresholds,
  });
  const attention = ranked
    .flatMap((row): Report["attention"] => {
      if (row.kind === "EVENT") {
        const name = names.get(row.projectId);
        return name === undefined
          ? []
          : [{ ...row, name, health: row.health.status }];
      }
      if (row.kind === "WORKLOAD") {
        const person = people.get(row.ownerId);
        return person ? [{ ...row, ...person }] : [];
      }
      const title = titles.get(row.taskId);
      if (title === undefined) return [];
      const count =
        row.kind === "ESCALATED"
          ? row.daysLate
          : row.kind === "ROLLOVER"
            ? row.rolloverCount
            : row.blockedDays;
      return [{ kind: row.kind, taskId: row.taskId, title, count }];
    })
    .slice(0, weeklySummaryAttentionLimit);

  const today = todayInBusinessTz(publishedAt);
  const eventThrough = addCalendarDays(today, 30);
  const projectCounts = new Map<string, number>();
  for (const { projectId } of done) {
    if (projectId !== null)
      projectCounts.set(projectId, (projectCounts.get(projectId) ?? 0) + 1);
  }
  return {
    weekStart,
    from,
    through,
    publishedAt: publishedAt.toISOString(),
    metrics: {
      done: { value: done.length, change: done.length - previousDone },
      onTime: {
        value: onTime,
        change:
          onTime !== null && previousOnTime !== null
            ? onTime - previousOnTime
            : null,
      },
      late: {
        value: late,
        change: previousOpen ? late - previousOpen.late : null,
      },
      blocked: {
        value: blocked,
        change: previousOpen ? blocked - previousOpen.blocked : null,
      },
    },
    attention,
    decisions:
      snapshot.decisions?.flatMap((decision) => {
        const title = titles.get(decision.taskId);
        return title === undefined ? [] : [{ ...decision, title }];
      }) ?? null,
    events: events
      .flatMap(({ date, health, ...event }) =>
        date && date >= today && date <= eventThrough
          ? [{ ...event, date, health: health.status }]
          : [],
      )
      .sort((a, b) => a.date.localeCompare(b.date)),
    highlights: [...projectCounts]
      .flatMap(([id, done]) => {
        const name = names.get(id);
        return name === undefined ? [] : [{ id, name, done }];
      })
      .sort(
        (a, b) =>
          b.done - a.done ||
          a.name.localeCompare(b.name) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, weeklySummaryHighlightLimit),
  };
}
