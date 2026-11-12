import { describe, expect, test } from "vitest";
import {
  projectMetrics,
  type ProjectMetricTask,
} from "../../src/lib/project-metrics";

const now = new Date("2026-10-28T07:00:00.000Z");
const context = {
  now,
  holidays: new Set<string>(),
  escalateAfterWD: 5,
  eventDate: null as string | null,
};
function task(overrides: Partial<ProjectMetricTask> = {}): ProjectMetricTask {
  return {
    status: "TODO",
    acceptance: "ACCEPTED",
    dueDate: "2026-10-29",
    dueTime: null,
    isBlocked: false,
    ...overrides,
  };
}
function health(
  tasks: readonly ProjectMetricTask[],
  overrides: Partial<typeof context> = {},
) {
  return projectMetrics(tasks, { ...context, ...overrides }).health;
}
const late = (overrides: Partial<ProjectMetricTask> = {}) =>
  task({ dueDate: "2026-10-27", ...overrides });

describe("project progress", () => {
  test("counts accepted work by status and excludes dropped/pending/declined", () => {
    expect(
      projectMetrics(
        [
          task(),
          task({ status: "IN_PROGRESS" }),
          task({ status: "IN_REVIEW" }),
          task({ status: "DONE", isBlocked: true, dueDate: "2026-01-01" }),
          task({ status: "DROPPED", isBlocked: true, dueDate: "2026-01-01" }),
          late({ acceptance: "PENDING", isBlocked: true }),
          late({ acceptance: "DECLINED", isBlocked: true }),
          task({ acceptance: "DECLINED", status: "DONE" }),
          task({ acceptance: "PENDING", status: "DONE" }),
        ],
        context,
      ),
    ).toEqual({
      done: 1,
      total: 4,
      inProgress: 1,
      inReview: 1,
      open: 3,
      progress: 0.25,
      health: { status: "ON_TRACK", reason: "ON_TRACK", count: 0 },
    });
  });

  test("empty or wholly excluded projects have a finite zero ratio", () => {
    for (const tasks of [[], [task({ status: "DROPPED" })]]) {
      expect(projectMetrics(tasks, context)).toEqual({
        done: 0,
        total: 0,
        inProgress: 0,
        inReview: 0,
        open: 0,
        progress: 0,
        health: { status: "ON_TRACK", reason: "ON_TRACK", count: 0 },
      });
    }
  });

  test("all completed work has full progress and no open work", () => {
    expect(projectMetrics([task({ status: "DONE" })], context)).toMatchObject({
      done: 1,
      total: 1,
      progress: 1,
      open: 0,
    });
  });

  test("a missing deadline never invents overdue work", () => {
    expect(health([task({ dueDate: null })], { escalateAfterWD: 0 })).toEqual({
      status: "ON_TRACK",
      reason: "ON_TRACK",
      count: 0,
    });
  });

  test("does not mutate tasks, holidays or the supplied instant", () => {
    const tasks = Object.freeze([Object.freeze(late())]);
    const holidays = new Set(["2026-10-26"]);
    const before = now.getTime();
    projectMetrics(tasks, { ...context, holidays });
    expect(tasks).toEqual([late()]);
    expect([...holidays]).toEqual(["2026-10-26"]);
    expect(now.getTime()).toBe(before);
  });
});

describe("project overdue and working-day health", () => {
  test.each([1, 2, 3, 4])(
    "%i overdue tasks use the three-task threshold",
    (count) => {
      expect(health(Array.from({ length: count }, () => late()))).toEqual({
        status: count >= 3 ? "OFF_TRACK" : "AT_RISK",
        reason: "OVERDUE",
        count,
      });
    },
  );

  test.each([
    ["2026-10-28T06:59:59.999Z", "ON_TRACK"],
    ["2026-10-28T07:00:00.000Z", "ON_TRACK"],
    ["2026-10-28T07:00:00.001Z", "AT_RISK"],
  ])("explicit Bahrain deadline at %s yields %s", (instant, status) => {
    expect(
      health([task({ dueDate: "2026-10-28", dueTime: "10:00" })], {
        now: new Date(instant),
      }).status,
    ).toBe(status);
  });

  test.each([
    ["2026-10-28T20:58:59.999Z", "ON_TRACK"],
    ["2026-10-28T20:59:00.000Z", "ON_TRACK"],
    ["2026-10-28T20:59:00.001Z", "AT_RISK"],
  ])("default 23:59 deadline at %s yields %s", (instant, status) => {
    expect(
      health([task({ dueDate: "2026-10-28" })], { now: new Date(instant) })
        .status,
    ).toBe(status);
  });

  test("escalates at the inclusive working-day threshold and counts only qualifying tasks", () => {
    expect(health([late({ dueDate: "2026-10-21" }), late()])).toEqual({
      status: "OFF_TRACK",
      reason: "ESCALATED",
      count: 1,
    });
    expect(health([late({ dueDate: "2026-10-22" })]).reason).toBe("OVERDUE");
  });

  test("holidays reduce lateness and Friday/Saturday add no working days", () => {
    expect(
      health([late({ dueDate: "2026-10-21" })], {
        holidays: new Set(["2026-10-26", "2026-10-23"]),
      }).reason,
    ).toBe("OVERDUE");
    expect(
      health([late({ dueDate: "2026-10-22" })], {
        now: new Date("2026-10-25T07:00:00.000Z"),
        escalateAfterWD: 2,
      }).reason,
    ).toBe("OVERDUE");
    expect(
      health([late({ dueDate: "2026-10-22" })], {
        now: new Date("2026-10-25T07:00:00.000Z"),
        escalateAfterWD: 1,
      }).reason,
    ).toBe("ESCALATED");
  });

  test("zero threshold escalates an already-passed same-day deadline", () => {
    expect(
      health([task({ dueDate: "2026-10-28", dueTime: "09:59" })], {
        escalateAfterWD: 0,
      }),
    ).toEqual({ status: "OFF_TRACK", reason: "ESCALATED", count: 1 });
  });

  test("blocked health counts only open accepted tasks", () => {
    expect(
      health([
        task({ isBlocked: true }),
        task({ status: "IN_PROGRESS", isBlocked: true }),
        task({ status: "IN_REVIEW", isBlocked: true }),
        task({ status: "DONE", isBlocked: true }),
        task({ status: "DROPPED", isBlocked: true }),
        task({ acceptance: "PENDING", isBlocked: true }),
        task({ acceptance: "DECLINED", isBlocked: true }),
      ]),
    ).toEqual({ status: "AT_RISK", reason: "BLOCKED", count: 3 });
  });
});

describe("event health and reason precedence", () => {
  test.each([
    ["2026-10-27", "OVERDUE"],
    ["2026-10-28", "EVENT_OVERDUE"],
    ["2026-11-04", "EVENT_OVERDUE"],
    ["2026-11-05", "OVERDUE"],
  ] as const)("seven-day window for %s yields %s", (eventDate, reason) => {
    expect(health([late()], { eventDate }).reason).toBe(reason);
  });

  test("event-overdue requires a task date strictly before the event", () => {
    const todayLate = task({ dueDate: "2026-10-28", dueTime: "09:00" });
    expect(health([todayLate], { eventDate: "2026-10-28" }).reason).toBe(
      "OVERDUE",
    );
    expect(health([todayLate, late()], { eventDate: "2026-10-28" })).toEqual({
      status: "OFF_TRACK",
      reason: "EVENT_OVERDUE",
      count: 1,
    });
  });

  test.each([
    ["2026-10-27", "ON_TRACK"],
    ["2026-10-28", "EVENT_PROGRESS"],
    ["2026-11-11", "EVENT_PROGRESS"],
    ["2026-11-12", "ON_TRACK"],
  ] as const)(
    "fourteen-day window for an empty event %s yields %s",
    (eventDate, reason) => {
      expect(health([], { eventDate }).reason).toBe(reason);
    },
  );

  test("exactly seventy percent is sufficient; just below is at risk", () => {
    const completed = Array.from({ length: 7 }, () => task({ status: "DONE" }));
    expect(
      health([...completed, task(), task(), task()], {
        eventDate: "2026-11-11",
      }),
    ).toEqual({ status: "ON_TRACK", reason: "ON_TRACK", count: 0 });
    expect(
      health([...completed, task(), task(), task(), task()], {
        eventDate: "2026-11-11",
      }),
    ).toEqual({ status: "AT_RISK", reason: "EVENT_PROGRESS", count: 0 });
  });

  test("event windows use Bahrain dates and calendar days, including holidays", () => {
    expect(
      health([], {
        now: new Date("2026-10-27T21:01:00.000Z"),
        eventDate: "2026-11-11",
        holidays: new Set(["2026-10-28", "2026-11-11"]),
      }).reason,
    ).toBe("EVENT_PROGRESS");
    expect(
      health([], {
        now: new Date("2026-10-27T20:59:00.000Z"),
        eventDate: "2026-11-11",
      }).reason,
    ).toBe("ON_TRACK");
  });

  test("escalation outranks overdue count, event overdue and blocking", () => {
    expect(
      health(
        [late({ dueDate: "2026-10-21", isBlocked: true }), late(), late()],
        {
          eventDate: "2026-10-29",
        },
      ),
    ).toEqual({ status: "OFF_TRACK", reason: "ESCALATED", count: 1 });
  });

  test("three overdue tasks outrank event overdue and blocking", () => {
    expect(
      health([late({ isBlocked: true }), late(), late()], {
        eventDate: "2026-10-29",
      }),
    ).toEqual({ status: "OFF_TRACK", reason: "OVERDUE", count: 3 });
  });

  test("event overdue outranks ordinary overdue and blocking", () => {
    expect(
      health([late({ isBlocked: true })], { eventDate: "2026-10-29" }),
    ).toEqual({
      status: "OFF_TRACK",
      reason: "EVENT_OVERDUE",
      count: 1,
    });
  });

  test("ordinary overdue outranks blocking and event progress", () => {
    expect(
      health([late({ isBlocked: true })], { eventDate: "2026-11-11" }),
    ).toEqual({
      status: "AT_RISK",
      reason: "OVERDUE",
      count: 1,
    });
  });

  test("blocking outranks low event progress", () => {
    expect(
      health([task({ isBlocked: true })], { eventDate: "2026-11-11" }),
    ).toEqual({
      status: "AT_RISK",
      reason: "BLOCKED",
      count: 1,
    });
  });
});

describe("metric context validation", () => {
  test.each([-1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid escalation threshold %s even without tasks",
    (escalateAfterWD) => {
      expect(() => projectMetrics([], { ...context, escalateAfterWD })).toThrow(
        RangeError,
      );
    },
  );

  test("rejects invalid instants and invalid holidays even without tasks", () => {
    expect(() =>
      projectMetrics([], { ...context, now: new Date("invalid") }),
    ).toThrow(RangeError);
    expect(() =>
      projectMetrics([], { ...context, holidays: new Set(["2026-02-30"]) }),
    ).toThrow(RangeError);
  });

  test.each(["2026-02-29", "0000-01-01", "2026-1-01", "2026-10-29T00:00:00Z"])(
    "rejects invalid event date %s even without tasks",
    (eventDate) => {
      expect(() => projectMetrics([], { ...context, eventDate })).toThrow(
        RangeError,
      );
    },
  );

  test("valid calendar extremes do not overflow an event-window calculation", () => {
    expect(
      health([], {
        now: new Date("9999-12-31T07:00:00.000Z"),
        eventDate: "9999-12-31",
      }).reason,
    ).toBe("EVENT_PROGRESS");
    expect(
      health([], {
        now: new Date("0001-01-01T07:00:00.000Z"),
        eventDate: "0001-01-15",
      }).reason,
    ).toBe("EVENT_PROGRESS");
  });
});
