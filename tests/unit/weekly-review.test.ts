import { describe, expect, it } from "vitest";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  isWeeklyReviewCandidate,
  weeklyReviewPeriod,
} from "../../src/lib/weekly-review";

describe("weeklyReviewPeriod", () => {
  it("uses business work-week anchors and the calendar window for upcoming events", () => {
    expect(weeklyReviewPeriod(new Date("2026-10-28T07:00:00Z"))).toEqual({
      today: "2026-10-28",
      weekStart: "2026-10-25",
      weekEnd: "2026-10-29",
      previousWeekStart: "2026-10-18",
      upcomingEventThrough: "2026-11-27",
      highlighted: false,
    });
  });

  it("highlights Sunday from midnight in Bahrain and keeps the upcoming week anchor over the weekend", () => {
    const saturday = weeklyReviewPeriod(new Date("2026-10-31T20:59:59Z"));
    const sunday = weeklyReviewPeriod(new Date("2026-10-31T21:00:00Z"));
    expect(saturday).toMatchObject({
      today: "2026-10-31",
      weekStart: "2026-11-01",
      highlighted: false,
    });
    expect(sunday).toMatchObject({
      today: "2026-11-01",
      weekStart: "2026-11-01",
      weekEnd: "2026-11-05",
      highlighted: true,
    });
  });
});

describe("isWeeklyReviewCandidate", () => {
  const now = new Date("2026-10-28T07:00:00Z");
  const task = {
    status: "TODO",
    acceptance: "ACCEPTED",
    isPrivate: false,
    dueDate: calendarDateToStorage("2026-10-28"),
    dueTime: null,
    rolloverCount: 0,
  } as const;

  it.each([
    ["09:59", true],
    ["10:00", false],
    ["10:01", false],
    [null, false],
  ])("checks the effective Bahrain deadline for %s", (dueTime, expected) => {
    expect(isWeeklyReviewCandidate({ ...task, dueTime }, now)).toBe(expected);
  });

  it("includes past dates and rolled work with a future date", () => {
    const previous = calendarDateToStorage("2026-10-27");
    const future = calendarDateToStorage("2026-10-29");
    expect(isWeeklyReviewCandidate({ ...task, dueDate: previous }, now)).toBe(
      true,
    );
    expect(isWeeklyReviewCandidate({ ...task, dueDate: future }, now)).toBe(
      false,
    );
    expect(
      isWeeklyReviewCandidate(
        { ...task, dueDate: future, rolloverCount: 1 },
        now,
      ),
    ).toBe(true);
  });

  it.each([
    { dueDate: null },
    { isPrivate: true },
    { acceptance: "PENDING" },
    { acceptance: "DECLINED" },
    { status: "DONE" },
    { status: "DROPPED" },
  ] as const)("excludes ineligible work after a rollover %j", (patch) => {
    expect(
      isWeeklyReviewCandidate({ ...task, rolloverCount: 2, ...patch }, now),
    ).toBe(false);
  });
});
