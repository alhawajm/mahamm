import type { Acceptance, TaskStatus } from "../generated/prisma/client";
import {
  calendarDateToStorage,
  deadlineInstant,
  todayInBusinessTz,
  workingDaysBetween,
} from "./time";

export interface ProjectMetricTask {
  readonly status: TaskStatus;
  readonly acceptance: Acceptance;
  readonly dueDate: string | null;
  readonly dueTime: string | null;
  readonly isBlocked: boolean;
}

export interface ProjectMetrics {
  readonly done: number;
  readonly total: number;
  readonly inProgress: number;
  readonly inReview: number;
  readonly open: number;
  readonly progress: number;
  readonly health: {
    readonly status: "ON_TRACK" | "AT_RISK" | "OFF_TRACK";
    readonly reason:
      | "ON_TRACK"
      | "OVERDUE"
      | "BLOCKED"
      | "ESCALATED"
      | "EVENT_OVERDUE"
      | "EVENT_PROGRESS";
    readonly count: number;
  };
}

interface ProjectMetricContext {
  readonly now: Date;
  readonly holidays: ReadonlySet<string>;
  readonly escalateAfterWD: number;
  readonly eventDate: string | null;
}

/** Callers supply only tasks visible to the viewer; these formulas perform no I/O. */
export function projectMetrics(
  tasks: readonly ProjectMetricTask[],
  context: ProjectMetricContext,
): ProjectMetrics {
  const today = todayInBusinessTz(context.now);
  if (
    !Number.isSafeInteger(context.escalateAfterWD) ||
    context.escalateAfterWD < 0
  )
    throw new RangeError(
      "Escalation threshold must be a nonnegative safe integer.",
    );
  // Validate holidays even when no overdue task needs a working-day interval.
  workingDaysBetween(today, today, context.holidays);
  const eventDays =
    context.eventDate === null
      ? null
      : (calendarDateToStorage(context.eventDate).getTime() -
          calendarDateToStorage(today).getTime()) /
        86_400_000;

  let done = 0;
  let total = 0;
  let inProgress = 0;
  let inReview = 0;
  let blocked = 0;
  let overdue = 0;
  let escalated = 0;
  let eventOverdue = 0;
  for (const task of tasks) {
    if (task.acceptance !== "ACCEPTED" || task.status === "DROPPED") continue;
    total++;
    if (task.status === "DONE") {
      done++;
      continue;
    }
    if (task.status === "IN_PROGRESS") inProgress++;
    if (task.status === "IN_REVIEW") inReview++;
    if (task.isBlocked) blocked++;
    if (
      task.dueDate === null ||
      deadlineInstant(task.dueDate, task.dueTime).getTime() >=
        context.now.getTime()
    )
      continue;
    overdue++;
    if (
      workingDaysBetween(task.dueDate, today, context.holidays) >=
      context.escalateAfterWD
    )
      escalated++;
    if (context.eventDate !== null && task.dueDate < context.eventDate)
      eventOverdue++;
  }
  const progress = total === 0 ? 0 : done / total;
  let health: ProjectMetrics["health"];
  if (escalated > 0)
    health = { status: "OFF_TRACK", reason: "ESCALATED", count: escalated };
  else if (overdue >= 3)
    health = { status: "OFF_TRACK", reason: "OVERDUE", count: overdue };
  else if (
    eventDays !== null &&
    eventDays >= 0 &&
    eventDays <= 7 &&
    eventOverdue > 0
  )
    health = {
      status: "OFF_TRACK",
      reason: "EVENT_OVERDUE",
      count: eventOverdue,
    };
  else if (overdue > 0)
    health = { status: "AT_RISK", reason: "OVERDUE", count: overdue };
  else if (blocked > 0)
    health = { status: "AT_RISK", reason: "BLOCKED", count: blocked };
  else if (
    eventDays !== null &&
    eventDays >= 0 &&
    eventDays <= 14 &&
    progress < 0.7
  )
    health = { status: "AT_RISK", reason: "EVENT_PROGRESS", count: 0 };
  else health = { status: "ON_TRACK", reason: "ON_TRACK", count: 0 };

  return {
    done,
    total,
    inProgress,
    inReview,
    open: total - done,
    progress,
    health,
  };
}
