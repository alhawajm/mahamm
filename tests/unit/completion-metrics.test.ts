import { describe, expect, test } from "vitest";
import { SEED_REFERENCE_ISO, SEED_TASKS } from "../../prisma/seed-data";
import {
  completionMetrics,
  completionPeriods,
  type MetricCompletion,
} from "../../src/lib/completion-metrics";
import { calendarDateFromStorage, deadlineInstant } from "../../src/lib/time";

const now = new Date(SEED_REFERENCE_ISO);
const noHolidays = new Set<string>();

function completion(
  completed: string,
  { started, deadline }: { started?: string; deadline?: string } = {},
): MetricCompletion {
  return {
    completedAt: new Date(completed),
    startedAt: started ? new Date(started) : null,
    deadlineAt: deadline ? new Date(deadline) : null,
  };
}

describe("completion metrics", () => {
  test("reuses seeded completions across all twelve finished Bahrain work weeks", () => {
    const historical = SEED_TASKS.flatMap((task) =>
      task.completedAt && task.dueDate
        ? [
            {
              completedAt: task.completedAt,
              startedAt: task.startedAt,
              deadlineAt: deadlineInstant(
                calendarDateFromStorage(task.dueDate),
                task.dueTime,
              ),
            },
          ]
        : [],
    );
    const result = completionMetrics(historical, now, noHolidays);

    expect(completionPeriods(now)).toMatchObject({
      today: "2026-10-28",
      weekStart: "2026-10-25",
      weekEnd: "2026-10-29",
      historyStartAt: new Date("2026-08-01T21:00:00.000Z"),
      monthStartAt: new Date("2026-09-30T21:00:00.000Z"),
    });
    expect(result.completedByWeek).toHaveLength(12);
    expect(result.completedByWeek[0]).toEqual({
      weekStart: "2026-08-02",
      count: 2,
    });
    expect(result.completedByWeek.at(-1)).toEqual({
      weekStart: "2026-10-18",
      count: 2,
    });
    expect(result.completedByWeek.every(({ count }) => count === 2)).toBe(true);
    expect(result).toMatchObject({
      doneThisWeek: 0,
      doneThisMonth: 7,
      priorFourWeekAverage: 2,
      onTime: { onTime: 6, completed: 8, rate: 0.75 },
      averageWorkingDays: 1,
    });
  });

  test("returns zero-filled history and unavailable rates without a sample", () => {
    const result = completionMetrics([], now, noHolidays);

    expect(result).toMatchObject({
      doneThisWeek: 0,
      doneThisMonth: 0,
      priorFourWeekAverage: 0,
      onTime: { onTime: 0, completed: 0, rate: null },
      averageWorkingDays: null,
    });
    expect(result.completedByWeek.map(({ count }) => count)).toEqual(
      Array(12).fill(0),
    );
  });

  test("uses only the last four completed work weeks and preserves exact deadline equality", () => {
    const result = completionMetrics(
      [
        completion("2026-09-24T10:00:00.000Z", {
          deadline: "2026-09-24T12:00:00.000Z",
        }),
        completion("2026-09-26T21:00:00.000Z", {
          deadline: "2026-09-26T21:00:00.000Z",
        }),
        completion("2026-10-18T10:00:00.001Z", {
          deadline: "2026-10-18T10:00:00.000Z",
        }),
        completion("2026-10-19T10:00:00.000Z"),
        completion("2026-10-25T10:00:00.000Z", {
          deadline: "2026-10-25T10:00:00.000Z",
        }),
      ],
      now,
      noHolidays,
    );

    expect(result).toMatchObject({
      doneThisWeek: 1,
      onTime: { onTime: 1, completed: 3, rate: 1 / 3 },
      priorFourWeekAverage: 0.75,
    });
    expect(result.completedByWeek.slice(-5).map(({ count }) => count)).toEqual([
      1, 1, 0, 0, 2,
    ]);
  });

  test("uses the Bahrain Thursday cutoff and includes weekend completions only in the month", () => {
    const completed = [
      completion("2026-10-29T20:59:59.999Z"),
      completion("2026-10-29T21:00:00.000Z"),
      completion("2026-10-30T21:01:00.000Z"),
      completion("2026-10-31T21:00:00.000Z"),
    ];
    const thursday = completionMetrics(
      completed,
      new Date("2026-10-29T20:59:59.999Z"),
      noHolidays,
    );
    const friday = completionMetrics(
      completed,
      new Date("2026-10-30T08:00:00.000Z"),
      noHolidays,
    );
    const saturday = completionMetrics(
      completed,
      new Date("2026-10-31T09:00:00.000Z"),
      noHolidays,
    );

    expect(thursday).toMatchObject({ doneThisWeek: 1, doneThisMonth: 1 });
    expect(thursday.completedByWeek.at(-1)).toEqual({
      weekStart: "2026-10-18",
      count: 0,
    });
    expect(friday).toMatchObject({ doneThisWeek: 0, doneThisMonth: 2 });
    expect(saturday).toMatchObject({ doneThisWeek: 0, doneThisMonth: 3 });
    expect(saturday.completedByWeek.at(-1)).toEqual({
      weekStart: "2026-10-25",
      count: 1,
    });
  });

  test("bounds the month and 30 calendar days over a Bahrain leap day", () => {
    const result = completionMetrics(
      [
        completion("2032-01-31T20:59:59.999Z", {
          started: "2032-01-01T08:00:00.000Z",
        }),
        completion("2032-01-31T21:00:00.000Z", {
          started: "2032-01-29T08:00:00.000Z",
        }),
        completion("2032-02-29T20:59:59.999Z", {
          started: "2032-02-29T09:00:00.000Z",
        }),
        completion("2032-02-29T21:00:00.000Z", {
          started: "2032-02-29T21:00:00.001Z",
        }),
        completion("2032-03-01T04:00:00.001Z", {
          started: "2032-02-15T08:00:00.000Z",
        }),
      ],
      new Date("2032-03-01T04:00:00.000Z"),
      noHolidays,
    );

    expect(result).toMatchObject({
      doneThisWeek: 2,
      doneThisMonth: 1,
      averageWorkingDays: 0.5,
    });
  });

  test("uses the holiday calendar for elapsed working days and counts completed work on holidays", () => {
    const result = completionMetrics(
      [
        completion("2026-10-26T14:00:00.000Z", {
          started: "2026-10-22T09:00:00.000Z",
        }),
        completion("2026-10-25T11:00:00.000Z", {
          started: "2026-10-22T09:00:00.000Z",
        }),
        completion("2026-10-27T09:00:00.000Z"),
      ],
      now,
      new Set(["2026-10-25"]),
    );

    expect(result).toMatchObject({ doneThisWeek: 3, averageWorkingDays: 0.5 });
  });
});
