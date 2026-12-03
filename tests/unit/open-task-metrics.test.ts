import { describe, expect, test } from "vitest";
import {
  openTaskMetrics,
  rankNeedsAttention,
  type OpenMetricTask,
  type OpenTaskMetric,
} from "../../src/lib/open-task-metrics";
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";

const now = deadlineInstant("2026-10-28", "10:00");
const thresholds = {
  overdueEscalation: 2,
  rolloverDecision: 3,
  staleOwner: 2,
  workloadLimit: 6,
};
const noHolidays = new Set<string>();

function task(overrides: Partial<OpenMetricTask> = {}): OpenMetricTask {
  return {
    id: "task",
    projectId: "project",
    ownerId: "owner",
    status: "TODO",
    acceptance: "ACCEPTED",
    isPrivate: false,
    dueDate: calendarDateToStorage("2026-10-29"),
    dueTime: null,
    isBlocked: false,
    blockedSince: null,
    lastActivityAt: now,
    rolloverCount: 0,
    ...overrides,
  };
}

function metric(
  overrides: Partial<OpenMetricTask> = {},
  holidays = noHolidays,
) {
  return openTaskMetrics(task(overrides), now, holidays, thresholds);
}

describe("open task metrics", () => {
  test.each<Partial<OpenMetricTask>>([
    { acceptance: "PENDING" },
    { acceptance: "DECLINED" },
    { status: "DONE" },
    { status: "DROPPED" },
  ])("excludes work that is not accepted and open (%o)", (overrides) => {
    expect(metric(overrides)).toBeNull();
  });

  test.each(["TODO", "IN_PROGRESS", "IN_REVIEW"] as const)(
    "measures accepted %s work",
    (status) => {
      expect(metric({ status })).toEqual({
        lateDays: null,
        dueThisWeek: true,
        stale: false,
        needsDecision: false,
        blockedDays: null,
        workload: true,
      });
    },
  );

  test("uses the precise Bahrain due time, even with zero working days late", () => {
    const dueDate = calendarDateToStorage("2026-10-28");
    expect(metric({ dueDate, dueTime: "10:00" })).toMatchObject({
      lateDays: null,
      dueThisWeek: true,
      workload: true,
    });
    expect(metric({ dueDate, dueTime: "09:59" })).toMatchObject({
      lateDays: 0,
      dueThisWeek: true,
      workload: true,
      needsDecision: false,
    });
  });

  test("treats workload as the union of this work week and overdue", () => {
    expect(
      metric({ dueDate: calendarDateToStorage("2026-10-22") }),
    ).toMatchObject({
      lateDays: 4,
      dueThisWeek: false,
      workload: true,
    });
    expect(
      metric({ dueDate: calendarDateToStorage("2026-10-30") }),
    ).toMatchObject({
      lateDays: null,
      dueThisWeek: false,
      workload: false,
    });
    expect(metric({ dueDate: null })).toMatchObject({
      lateDays: null,
      dueThisWeek: false,
      workload: false,
      needsDecision: false,
    });
    expect(
      openTaskMetrics(
        task({ dueDate: calendarDateToStorage("2026-11-01") }),
        deadlineInstant("2026-10-30", "00:00"),
        noHolidays,
        thresholds,
      ),
    ).toMatchObject({ dueThisWeek: true, workload: true });
  });

  test("flags either the overdue threshold or the rollover threshold", () => {
    const dueDate = calendarDateToStorage("2026-10-26");
    expect(metric({ dueDate, rolloverCount: 2 })).toMatchObject({
      lateDays: 2,
      needsDecision: true,
    });
    expect(
      metric({ dueDate, rolloverCount: 2 }, new Set(["2026-10-27"])),
    ).toMatchObject({ lateDays: 1, needsDecision: false });
    expect(metric({ rolloverCount: 3 })).toMatchObject({
      lateDays: null,
      needsDecision: true,
    });
  });

  test("measures stale In Progress and blocked work in working days", () => {
    const monday = deadlineInstant("2026-10-26", "17:00");
    const info = {
      status: "IN_PROGRESS",
      isBlocked: true,
      blockedSince: monday,
      lastActivityAt: monday,
    } as const;
    expect(metric(info)).toMatchObject({ stale: true, blockedDays: 2 });
    expect(metric(info, new Set(["2026-10-27"]))).toMatchObject({
      stale: false,
      blockedDays: 1,
    });
    expect(
      metric({ ...info, status: "IN_REVIEW", isBlocked: false }),
    ).toMatchObject({ stale: false, blockedDays: null });
  });

  test("does not age missing blocks or timestamps later than the clock", () => {
    const later = deadlineInstant("2026-10-28", "10:01");
    expect(metric({ isBlocked: true })).toMatchObject({ blockedDays: null });
    expect(
      metric({
        status: "IN_PROGRESS",
        lastActivityAt: later,
        isBlocked: true,
        blockedSince: later,
      }),
    ).toMatchObject({ stale: false, blockedDays: null });
  });
});

describe("Needs attention", () => {
  function entry(
    overrides: Partial<OpenMetricTask>,
    metrics: Partial<OpenTaskMetric>,
  ) {
    return {
      task: task(overrides),
      metric: {
        lateDays: null,
        dueThisWeek: false,
        stale: false,
        needsDecision: false,
        blockedDays: null,
        workload: false,
        ...metrics,
      },
    };
  }

  test("puts task reasons first, uses one reason, and includes shared workload and event risks", () => {
    const offTrack = {
      status: "OFF_TRACK",
      reason: "ESCALATED",
      count: 1,
    } as const;
    const atRisk = {
      status: "AT_RISK",
      reason: "EVENT_PROGRESS",
      count: 0,
    } as const;
    expect(
      rankNeedsAttention({
        tasks: [
          entry({ id: "blocked" }, { blockedDays: 2 }),
          entry(
            { id: "rolled", rolloverCount: 3 },
            { lateDays: 1, blockedDays: 4 },
          ),
          entry({ id: "private", isPrivate: true }, { lateDays: 9 }),
          entry(
            { id: "late-older", rolloverCount: 6 },
            { lateDays: 5, blockedDays: 5 },
          ),
          entry({ id: "late-newer" }, { lateDays: 2 }),
          entry({ id: "blocked-today" }, { lateDays: 0, blockedDays: 0 }),
          entry({ id: "recent-block" }, { blockedDays: 1 }),
          entry({ id: "clear" }, {}),
        ],
        workloads: [
          { ownerId: "at-limit", count: 6 },
          { ownerId: "high-load", count: 7 },
        ],
        events: [
          { projectId: "off-track", health: offTrack },
          {
            projectId: "on-track",
            health: { status: "ON_TRACK", reason: "ON_TRACK", count: 0 },
          },
          { projectId: "at-risk", health: atRisk },
        ],
        thresholds,
      }),
    ).toEqual([
      { kind: "ESCALATED", taskId: "late-older", daysLate: 5 },
      { kind: "ESCALATED", taskId: "late-newer", daysLate: 2 },
      { kind: "ROLLOVER", taskId: "rolled", rolloverCount: 3 },
      { kind: "BLOCKED", taskId: "blocked", blockedDays: 2 },
      { kind: "WORKLOAD", ownerId: "high-load", count: 7 },
      { kind: "EVENT", projectId: "off-track", health: offTrack },
      { kind: "EVENT", projectId: "at-risk", health: atRisk },
    ]);
  });

  test("keeps zero working days late distinct from a deadline that has not passed", () => {
    const dueDate = calendarDateToStorage("2026-10-28");
    const noGrace = { ...thresholds, overdueEscalation: 0 };
    const dueNow = task({ id: "due-now", dueDate, dueTime: "10:00" });
    const pastDue = task({ id: "past-due", dueDate, dueTime: "09:59" });
    const tasks = [dueNow, pastDue].flatMap((task) => {
      const metric = openTaskMetrics(task, now, noHolidays, noGrace);
      return metric ? [{ task, metric }] : [];
    });
    expect(tasks.map(({ metric }) => metric.needsDecision)).toEqual([
      false,
      true,
    ]);
    expect(
      rankNeedsAttention({
        tasks,
        workloads: [],
        events: [],
        thresholds: noGrace,
      }),
    ).toEqual([{ kind: "ESCALATED", taskId: "past-due", daysLate: 0 }]);
  });
});
