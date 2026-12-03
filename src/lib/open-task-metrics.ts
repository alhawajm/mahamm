import type { Task } from "../generated/prisma/client";
import type { ProjectMetrics } from "./project-metrics";
import { overdueWorkingDays } from "./reminders";
import { taskStatusTransitions } from "./task-lifecycle";
import {
  calendarDateFromStorage,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
  workingDaysBetween,
} from "./time";

export type OpenMetricTask = Pick<
  Task,
  | "id"
  | "ownerId"
  | "projectId"
  | "status"
  | "acceptance"
  | "isPrivate"
  | "dueDate"
  | "dueTime"
  | "isBlocked"
  | "blockedSince"
  | "lastActivityAt"
  | "rolloverCount"
>;

export interface OpenMetricThresholds {
  readonly overdueEscalation: number;
  readonly rolloverDecision: number;
  readonly staleOwner: number;
}

export interface OpenTaskMetric {
  readonly lateDays: number | null;
  readonly dueThisWeek: boolean;
  readonly stale: boolean;
  readonly needsDecision: boolean;
  readonly blockedDays: number | null;
  readonly workload: boolean;
}

/** Calculate an open task's metrics after the caller applies viewer access. */
export function openTaskMetrics(
  task: OpenMetricTask,
  now: Date,
  holidays: ReadonlySet<string>,
  thresholds: OpenMetricThresholds,
): OpenTaskMetric | null {
  if (
    task.acceptance !== "ACCEPTED" ||
    !taskStatusTransitions.DROP.from.some((status) => status === task.status)
  ) {
    return null;
  }
  const today = todayInBusinessTz(now);
  const due = task.dueDate ? calendarDateFromStorage(task.dueDate) : null;
  const lateDays = task.dueDate
    ? overdueWorkingDays(task.dueDate, task.dueTime, today, now, holidays)
    : null;
  const dueThisWeek =
    due !== null &&
    due >= startOfWorkWeek(today) &&
    due <= endOfWorkWeek(today);
  const stale =
    task.status === "IN_PROGRESS" &&
    task.lastActivityAt <= now &&
    workingDaysBetween(
      todayInBusinessTz(task.lastActivityAt),
      today,
      holidays,
    ) >= thresholds.staleOwner;
  const blockedDays =
    task.isBlocked && task.blockedSince && task.blockedSince <= now
      ? workingDaysBetween(
          todayInBusinessTz(task.blockedSince),
          today,
          holidays,
        )
      : null;
  return {
    lateDays,
    dueThisWeek,
    stale,
    needsDecision:
      task.rolloverCount >= thresholds.rolloverDecision ||
      (lateDays !== null && lateDays >= thresholds.overdueEscalation),
    blockedDays,
    workload: dueThisWeek || lateDays !== null,
  };
}

export type NeedsAttentionRow =
  | { kind: "ESCALATED"; taskId: string; daysLate: number }
  | { kind: "ROLLOVER"; taskId: string; rolloverCount: number }
  | { kind: "BLOCKED"; taskId: string; blockedDays: number }
  | { kind: "WORKLOAD"; ownerId: string; count: number }
  | { kind: "EVENT"; projectId: string; health: ProjectMetrics["health"] };

/** Use shared work for attention, keeping the caller's order within each reason. */
export function rankNeedsAttention({
  tasks,
  workloads,
  events,
  thresholds,
}: {
  readonly tasks: readonly { task: OpenMetricTask; metric: OpenTaskMetric }[];
  readonly workloads: readonly { ownerId: string; count: number }[];
  readonly events: readonly {
    projectId: string;
    health: ProjectMetrics["health"];
  }[];
  readonly thresholds: Pick<
    OpenMetricThresholds,
    "overdueEscalation" | "rolloverDecision"
  > & { workloadLimit: number };
}): NeedsAttentionRow[] {
  const escalated: NeedsAttentionRow[] = [];
  const rolledOver: NeedsAttentionRow[] = [];
  const blocked: NeedsAttentionRow[] = [];
  for (const { task, metric } of tasks) {
    if (task.isPrivate) continue;
    const taskId = task.id;
    if (
      metric.lateDays !== null &&
      metric.lateDays >= thresholds.overdueEscalation
    ) {
      escalated.push({ kind: "ESCALATED", taskId, daysLate: metric.lateDays });
    } else if (task.rolloverCount >= thresholds.rolloverDecision) {
      rolledOver.push({
        kind: "ROLLOVER",
        taskId,
        rolloverCount: task.rolloverCount,
      });
    } else if (metric.blockedDays !== null && metric.blockedDays >= 2) {
      blocked.push({
        kind: "BLOCKED",
        taskId,
        blockedDays: metric.blockedDays,
      });
    }
  }
  const rows = [...escalated, ...rolledOver, ...blocked];
  for (const { ownerId, count } of workloads) {
    if (count > thresholds.workloadLimit) {
      rows.push({ kind: "WORKLOAD", ownerId, count });
    }
  }
  for (const { projectId, health } of events) {
    if (health.status !== "ON_TRACK")
      rows.push({ kind: "EVENT", projectId, health });
  }
  return rows;
}
