import { expect, test } from "vitest";
import {
  firstRecurrenceNominalDate,
  nextRecurrenceNominalDate,
  recurrenceCandidatesThrough,
  recurrenceNominalHorizon,
  recurrenceRunWindow,
  snapRecurrenceDueDate,
} from "../../src/lib/recurrence-calendar";

const noHolidays = new Set<string>();

test("selects the anchor day or the next selected day within the current recurrence week", () => {
  const pattern = { weekdays: [4, 0, 3, 3], everyNWeeks: 2 } as const;
  expect(firstRecurrenceNominalDate("2026-10-25", pattern)).toBe("2026-10-25");
  expect(firstRecurrenceNominalDate("2026-10-26", pattern)).toBe("2026-10-28");
  expect(firstRecurrenceNominalDate("2026-10-28", pattern, false)).toBe(
    "2026-10-29",
  );
  expect(pattern.weekdays).toEqual([4, 0, 3, 3]);
});

test("takes every selected day in a recurrence week before moving to the next interval", () => {
  const pattern = { weekdays: [0, 2, 4], everyNWeeks: 3 };
  let date = firstRecurrenceNominalDate("2026-10-26", pattern);
  const occurrences = [date];
  for (let index = 0; index < 4; index++) {
    date = nextRecurrenceNominalDate(date, pattern);
    occurrences.push(date);
  }
  expect(occurrences).toEqual([
    "2026-10-27",
    "2026-10-29",
    "2026-11-15",
    "2026-11-17",
    "2026-11-19",
  ]);
});

test.each([
  ["2026-10-28", 1, 2, "2026-11-09"],
  ["2026-10-31", 0, 2, "2026-11-08"],
  ["2026-12-31", 4, 1, "2027-01-07"],
  ["2024-02-22", 4, 1, "2024-02-29"],
])(
  "advances from %s to cadence weekday %i every %i weeks",
  (date, weekday, everyNWeeks, expected) => {
    expect(
      nextRecurrenceNominalDate(date, { weekdays: [weekday], everyNWeeks }),
    ).toBe(expected);
  },
);

test("keeps legacy weekend occurrences distinct through calendar arithmetic", () => {
  const pattern = { weekdays: [5, 6], everyNWeeks: 2 };
  const friday = firstRecurrenceNominalDate("2026-10-28", pattern);
  const saturday = nextRecurrenceNominalDate(friday, pattern);
  expect(friday).toBe("2026-10-30");
  expect(saturday).toBe("2026-10-31");
  expect(nextRecurrenceNominalDate(saturday, pattern)).toBe("2026-11-13");
  expect(snapRecurrenceDueDate(friday, noHolidays)).toBe("2026-10-29");
  expect(snapRecurrenceDueDate(saturday, noHolidays)).toBe("2026-10-29");
});

test("moves holidays back across weekends without shifting the nominal pattern", () => {
  const holidays = new Set(["2026-12-16", "2026-12-17", "2026-12-20"]);
  const pattern = { weekdays: [0, 3], everyNWeeks: 2 };
  const sunday = "2026-12-20";
  expect(snapRecurrenceDueDate(sunday, holidays)).toBe("2026-12-15");
  const wednesday = nextRecurrenceNominalDate(sunday, pattern);
  expect(wednesday).toBe("2026-12-23");
  expect(snapRecurrenceDueDate(wednesday, holidays)).toBe(wednesday);
  expect(nextRecurrenceNominalDate(wednesday, pattern)).toBe("2027-01-03");
  expect([...holidays]).toEqual(["2026-12-16", "2026-12-17", "2026-12-20"]);
});

test.each([
  { weekdays: [], everyNWeeks: 1 },
  { weekdays: [-1], everyNWeeks: 1 },
  { weekdays: [7], everyNWeeks: 1 },
  { weekdays: [1.5], everyNWeeks: 1 },
  { weekdays: [2], everyNWeeks: 0 },
  { weekdays: [2], everyNWeeks: -1 },
  { weekdays: [2], everyNWeeks: 1.5 },
  { weekdays: [2], everyNWeeks: Number.MAX_SAFE_INTEGER },
])("rejects malformed weekly patterns %j", (pattern) => {
  expect(() => firstRecurrenceNominalDate("2026-10-25", pattern)).toThrow(
    RangeError,
  );
});

test("rejects malformed dates and arithmetic beyond the supported calendar", () => {
  const pattern = { weekdays: [0], everyNWeeks: 1 };
  expect(() => firstRecurrenceNominalDate("2026-02-29", pattern)).toThrow(
    RangeError,
  );
  expect(() => nextRecurrenceNominalDate("9999-12-31", pattern)).toThrow(
    RangeError,
  );
  expect(() =>
    snapRecurrenceDueDate("2026-12-16", new Set(["weekend"])),
  ).toThrow(RangeError);
});

test("opens the daily run at Bahrain 00:10 and uses the same key on retry", () => {
  const before = new Date("2026-10-29T21:09:59.999Z");
  const first = new Date("2026-10-29T21:10:00.000Z");
  const later = new Date("2026-10-30T18:00:00.000Z");
  expect(recurrenceRunWindow(before)).toBeNull();
  expect(recurrenceRunWindow(first)).toEqual({
    today: "2026-10-30",
    now: first,
    runKey: "recur:2026-10-30",
  });
  expect(recurrenceRunWindow(later)?.runKey).toBe("recur:2026-10-30");
  expect(
    recurrenceRunWindow(new Date("2026-10-30T21:10:00.000Z"))?.runKey,
  ).toBe("recur:2026-10-31");
});

test("looks ahead through weekends and holidays so shifted work can appear early", () => {
  const holidays = new Set(["2026-10-29", "2026-11-01"]);
  const today = "2026-10-28";
  const horizon = recurrenceNominalHorizon(today, holidays);
  const pattern = { weekdays: [0, 4], everyNWeeks: 1 };
  expect(horizon).toBe("2026-11-01");
  expect([
    ...recurrenceCandidatesThrough("2026-10-29", horizon, pattern, holidays),
  ]).toEqual([
    { nominalDate: "2026-10-29", dueDate: today },
    { nominalDate: "2026-11-01", dueDate: today },
  ]);
  expect(recurrenceNominalHorizon("2026-10-29", noHolidays)).toBe("2026-10-31");
  expect([
    ...recurrenceCandidatesThrough("2026-11-05", horizon, pattern, holidays),
  ]).toEqual([]);
});

test("leaves overdue candidates available after an interrupted run", () => {
  const pattern = { weekdays: [4], everyNWeeks: 2 };
  expect([
    ...recurrenceCandidatesThrough(
      "2026-10-01",
      recurrenceNominalHorizon("2026-10-28", noHolidays),
      pattern,
      noHolidays,
    ),
  ]).toEqual([
    { nominalDate: "2026-10-01", dueDate: "2026-10-01" },
    { nominalDate: "2026-10-15", dueDate: "2026-10-15" },
  ]);
});
