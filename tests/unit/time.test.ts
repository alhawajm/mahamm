import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vitest";

import {
  BUSINESS_TZ,
  addWorkingDays,
  deadlineInstant,
  endOfWorkWeek,
  isWorkingDay,
  startOfWorkWeek,
  todayInBusinessTz,
  workingDaysBetween,
} from "../../src/lib/time";

const noHolidays: ReadonlySet<string> = new Set();
const nationalDaySample: ReadonlySet<string> = new Set([
  "2026-12-16",
  "2026-12-17",
]);

describe("Bahrain business dates", () => {
  test("uses the documented business zone", () => {
    expect(BUSINESS_TZ).toBe("Asia/Bahrain");
  });

  test.each([
    ["2026-10-27T20:59:59.999Z", "2026-10-27"],
    ["2026-10-27T21:00:00.000Z", "2026-10-28"],
    ["2026-10-28T07:00:00.000Z", "2026-10-28"],
    ["2026-12-31T21:00:00.000Z", "2027-01-01"],
    ["2024-02-28T21:00:00.000Z", "2024-02-29"],
    ["2024-02-29T21:00:00.000Z", "2024-03-01"],
    ["2026-01-15T21:00:00.000Z", "2026-01-16"],
    ["2026-07-15T21:00:00.000Z", "2026-07-16"],
  ])("maps instant %s to business date %s", (instant, expected) => {
    expect(todayInBusinessTz(new Date(instant))).toBe(expected);
  });

  test("does not mutate its supplied instant", () => {
    const supplied = new Date("2026-10-27T21:00:00.000Z");
    const initial = supplied.getTime();
    todayInBusinessTz(supplied);
    expect(supplied.getTime()).toBe(initial);
  });

  test("rejects an invalid instant", () => {
    expect(() => todayInBusinessTz(new Date(Number.NaN))).toThrow(RangeError);
    expect(() => todayInBusinessTz(null as unknown as Date)).toThrow(
      RangeError,
    );
  });

  test("rejects an instant whose Bahrain projection exceeds the Date range", () => {
    expect(() => todayInBusinessTz(new Date(8.64e15))).toThrow(RangeError);
  });
});

describe("working-day membership", () => {
  test.each([
    ["2026-10-25", true],
    ["2026-10-26", true],
    ["2026-10-27", true],
    ["2026-10-28", true],
    ["2026-10-29", true],
    ["2026-10-30", false],
    ["2026-10-31", false],
    ["2026-11-01", true],
    ["2000-02-29", true],
    ["0099-01-01", true],
  ])("classifies %s as working=%s", (date, expected) => {
    expect(isWorkingDay(date, noHolidays)).toBe(expected);
  });

  test("excludes holiday weekdays and leaves the supplied calendar unchanged", () => {
    const holidays = new Set(["2026-12-16", "2026-12-17", "2026-12-18"]);
    const before = [...holidays];
    expect(isWorkingDay("2026-12-15", holidays)).toBe(true);
    expect(isWorkingDay("2026-12-16", holidays)).toBe(false);
    expect(isWorkingDay("2026-12-17", holidays)).toBe(false);
    expect(isWorkingDay("2026-12-18", holidays)).toBe(false);
    expect([...holidays]).toEqual(before);
  });
});

describe("adding signed working days", () => {
  test.each([
    ["2026-10-28", 0, "2026-10-28"],
    ["2026-10-30", 0, "2026-10-30"],
    ["2026-10-31", 0, "2026-10-31"],
    ["2026-10-29", 1, "2026-11-01"],
    ["2026-10-30", 1, "2026-11-01"],
    ["2026-10-31", 1, "2026-11-01"],
    ["2026-10-28", 2, "2026-11-01"],
    ["2026-11-01", -1, "2026-10-29"],
    ["2026-10-30", -1, "2026-10-29"],
    ["2026-10-31", -1, "2026-10-29"],
    ["2026-10-29", -1, "2026-10-28"],
    ["2026-10-28", -3, "2026-10-25"],
    ["2026-10-25", -1, "2026-10-22"],
    ["2026-10-26", -2, "2026-10-22"],
    ["2026-12-31", 1, "2027-01-03"],
    ["2024-02-28", 1, "2024-02-29"],
    ["2024-02-29", 1, "2024-03-03"],
    ["2024-03-03", -1, "2024-02-29"],
  ])("adds working days from %s by %i", (date, amount, expected) => {
    expect(addWorkingDays(date, amount, noHolidays)).toBe(expected);
  });

  test("skips consecutive holidays and the weekend in both directions", () => {
    expect(addWorkingDays("2026-12-15", 1, nationalDaySample)).toBe(
      "2026-12-20",
    );
    expect(addWorkingDays("2026-12-20", -1, nationalDaySample)).toBe(
      "2026-12-15",
    );
    expect(addWorkingDays("2026-12-15", 2, nationalDaySample)).toBe(
      "2026-12-21",
    );
    expect(addWorkingDays("2026-12-21", -2, nationalDaySample)).toBe(
      "2026-12-15",
    );
  });

  test("zero preserves a holiday instead of snapping to a working day", () => {
    expect(addWorkingDays("2026-12-16", 0, nationalDaySample)).toBe(
      "2026-12-16",
    );
  });

  test("crosses multiple weeks with holidays in either direction", () => {
    expect(addWorkingDays("2026-12-13", 8, nationalDaySample)).toBe(
      "2026-12-27",
    );
    expect(addWorkingDays("2026-12-27", -8, nationalDaySample)).toBe(
      "2026-12-13",
    );
  });

  test("does not mutate the holiday set while traversing it", () => {
    const holidays = new Set(nationalDaySample);
    const before = [...holidays];
    addWorkingDays("2026-12-15", 3, holidays);
    addWorkingDays("2026-12-22", -3, holidays);
    expect([...holidays]).toEqual(before);
  });

  test.each([
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    0.5,
    -0.5,
    Number.MAX_SAFE_INTEGER + 1,
    Number.MIN_SAFE_INTEGER - 1,
  ])("rejects a non-safe-integer step %s", (amount) => {
    expect(() => addWorkingDays("2026-10-28", amount, noHolidays)).toThrow(
      RangeError,
    );
  });

  test.each([Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER])(
    "rejects a safe-integer step %s whose result exceeds the date domain",
    (amount) => {
      expect(() => addWorkingDays("2026-10-28", amount, noHolidays)).toThrow(
        RangeError,
      );
    },
  );
});

describe("working-day interval counts", () => {
  test.each([
    ["2026-10-28", "2026-10-28", 0],
    ["2026-10-30", "2026-10-30", 0],
    ["2026-10-25", "2026-10-29", 4],
    ["2026-10-24", "2026-10-29", 5],
    ["2026-10-28", "2026-10-29", 1],
    ["2026-10-29", "2026-10-30", 0],
    ["2026-10-29", "2026-10-31", 0],
    ["2026-10-29", "2026-11-01", 1],
    ["2026-10-30", "2026-11-02", 2],
    ["2026-12-31", "2027-01-03", 1],
    ["2024-02-28", "2024-03-03", 2],
  ])("counts (%s, %s] as %i working days", (start, end, expected) => {
    expect(workingDaysBetween(start, end, noHolidays)).toBe(expected);
  });

  test("excludes the start, includes the end, and excludes holiday dates", () => {
    const holidayAtStart = new Set(["2026-10-26"]);
    const holidayAtEnd = new Set(["2026-10-29"]);
    expect(workingDaysBetween("2026-10-26", "2026-10-29", holidayAtStart)).toBe(
      3,
    );
    expect(workingDaysBetween("2026-10-26", "2026-10-29", holidayAtEnd)).toBe(
      2,
    );
    expect(
      workingDaysBetween("2026-12-15", "2026-12-20", nationalDaySample),
    ).toBe(1);
    expect(
      workingDaysBetween("2026-12-16", "2026-12-16", nationalDaySample),
    ).toBe(0);
  });

  test("returns zero for an interval whose weekdays are all holidays", () => {
    const holidays = new Set([
      "2026-10-25",
      "2026-10-26",
      "2026-10-27",
      "2026-10-28",
      "2026-10-29",
    ]);
    expect(workingDaysBetween("2026-10-24", "2026-10-31", holidays)).toBe(0);
  });

  test("rejects a reversed interval instead of silently changing its meaning", () => {
    expect(() =>
      workingDaysBetween("2026-10-29", "2026-10-28", noHolidays),
    ).toThrow(RangeError);
  });

  test("handles multiple weeks and ignores outside or weekend holidays", () => {
    expect(
      workingDaysBetween("2026-12-13", "2026-12-27", nationalDaySample),
    ).toBe(8);
    const holidays = new Set(["2026-10-01", "2026-10-30", "2026-12-17"]);
    expect(workingDaysBetween("2026-10-25", "2026-11-01", holidays)).toBe(5);
  });
});

describe("Sunday-through-Thursday week anchors", () => {
  test.each([
    ["2026-10-25", "2026-10-25", "2026-10-29"],
    ["2026-10-26", "2026-10-25", "2026-10-29"],
    ["2026-10-27", "2026-10-25", "2026-10-29"],
    ["2026-10-28", "2026-10-25", "2026-10-29"],
    ["2026-10-29", "2026-10-25", "2026-10-29"],
    ["2026-10-30", "2026-11-01", "2026-11-05"],
    ["2026-10-31", "2026-11-01", "2026-11-05"],
    ["2026-11-01", "2026-11-01", "2026-11-05"],
    ["2026-12-31", "2026-12-27", "2026-12-31"],
    ["2027-01-01", "2027-01-03", "2027-01-07"],
    ["2027-01-02", "2027-01-03", "2027-01-07"],
    ["2024-02-29", "2024-02-25", "2024-02-29"],
    ["2024-03-01", "2024-03-03", "2024-03-07"],
  ])("anchors %s to Sunday %s and Thursday %s", (date, sunday, thursday) => {
    expect(startOfWorkWeek(date)).toBe(sunday);
    expect(endOfWorkWeek(date)).toBe(thursday);
  });

  test("keeps the calendar Thursday anchor even when Thursday is a holiday", () => {
    expect(isWorkingDay("2026-12-17", nationalDaySample)).toBe(false);
    expect(startOfWorkWeek("2026-12-17")).toBe("2026-12-13");
    expect(endOfWorkWeek("2026-12-17")).toBe("2026-12-17");
  });
});

describe("effective deadline instants", () => {
  test("rejects a nonexistent wall time in Bahrain's historical forward gap", () => {
    expect(() => deadlineInstant("1920-01-01", "00:00")).toThrow(RangeError);
  });

  test.each([undefined, null, "23:59"])(
    "uses 23:59 Bahrain time when the due time is %s",
    (time) => {
      expect(deadlineInstant("2026-10-28", time).toISOString()).toBe(
        "2026-10-28T20:59:00.000Z",
      );
    },
  );

  test("uses the same default when the optional argument is omitted", () => {
    expect(deadlineInstant("2026-10-28").toISOString()).toBe(
      "2026-10-28T20:59:00.000Z",
    );
  });

  test.each(["0001-01-01", "0099-01-01"])(
    "preserves the calendar year and exact wall time for %s",
    (date) => {
      const instant = deadlineInstant(date, "12:30");
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: BUSINESS_TZ,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23",
        })
          .formatToParts(instant)
          .map(({ type, value }) => [type, value]),
      );
      expect(parts.year.padStart(4, "0")).toBe(date.slice(0, 4));
      expect(parts.month).toBe("01");
      expect(parts.day).toBe("01");
      expect([parts.hour, parts.minute, parts.second]).toEqual([
        "12",
        "30",
        "00",
      ]);
    },
  );

  test("rejects a non-string due time", () => {
    expect(() =>
      deadlineInstant("2026-10-28", 730 as unknown as string),
    ).toThrow(RangeError);
  });

  test.each([
    ["2026-10-28", "00:00", "2026-10-27T21:00:00.000Z"],
    ["2026-10-28", "03:00", "2026-10-28T00:00:00.000Z"],
    ["2026-10-28", "07:30", "2026-10-28T04:30:00.000Z"],
    ["2026-10-28", "12:05", "2026-10-28T09:05:00.000Z"],
    ["2027-01-01", "00:00", "2026-12-31T21:00:00.000Z"],
    ["2024-02-29", "00:00", "2024-02-28T21:00:00.000Z"],
    ["2026-01-15", "12:00", "2026-01-15T09:00:00.000Z"],
    ["2026-07-15", "12:00", "2026-07-15T09:00:00.000Z"],
  ])("converts %s at %s to UTC %s", (date, time, expected) => {
    expect(deadlineInstant(date, time).toISOString()).toBe(expected);
  });

  test.each([
    "",
    "0:00",
    "00:0",
    "24:00",
    "23:60",
    "-1:00",
    "12:30:00",
    "12:30Z",
    "12:30+03:00",
    " 12:30",
    "12:30 ",
    "12:30\n",
    "12:30\r",
    "12:30\r\n",
    "12.30",
    "٠٧:٣٠",
  ])("rejects malformed HH:mm time %j", (time) => {
    expect(() => deadlineInstant("2026-10-28", time)).toThrow(RangeError);
  });
});

describe("strict calendar input validation", () => {
  test.each([
    "",
    "not-a-date",
    "26-10-28",
    "0000-01-01",
    "10000-01-01",
    "2026-2-03",
    "2026-02-3",
    "2026-02-30",
    "2025-02-29",
    "1900-02-29",
    "2026-00-10",
    "2026-13-01",
    "2026-01-00",
    "2026-01-32",
    "2026/10/28",
    " 2026-10-28",
    "2026-10-28 ",
    "2026-10-28T00:00:00Z",
    "٢٠٢٦-١٠-٢٨",
  ])("rejects malformed or impossible date %j", (date) => {
    expect(() => isWorkingDay(date, noHolidays)).toThrow(RangeError);
    expect(() => deadlineInstant(date)).toThrow(RangeError);
  });

  test.each([
    {
      name: "addWorkingDays",
      consume: (date: string) => addWorkingDays(date, 0, noHolidays),
    },
    {
      name: "workingDaysBetween start",
      consume: (date: string) =>
        workingDaysBetween(date, "2026-10-28", noHolidays),
    },
    {
      name: "workingDaysBetween end",
      consume: (date: string) =>
        workingDaysBetween("2026-10-28", date, noHolidays),
    },
    { name: "startOfWorkWeek", consume: startOfWorkWeek },
    { name: "endOfWorkWeek", consume: endOfWorkWeek },
  ])("$name rejects invalid input before calculating", ({ consume }) => {
    expect(() => consume("2026-02-30")).toThrow(RangeError);
  });

  test("rejects malformed holiday members without modifying the set", () => {
    const holidays = new Set(["2026-10-28", "2026-02-30"]);
    const before = [...holidays];
    expect(() => isWorkingDay("2026-10-28", holidays)).toThrow(RangeError);
    expect(() => addWorkingDays("2026-10-28", 0, holidays)).toThrow(RangeError);
    expect(() =>
      workingDaysBetween("2026-10-28", "2026-10-28", holidays),
    ).toThrow(RangeError);
    expect([...holidays]).toEqual(before);
  });

  test("rejects a non-string calendar date", () => {
    expect(() => isWorkingDay(null as unknown as string, noHolidays)).toThrow(
      RangeError,
    );
  });

  test("rejects week or working-day results outside the four-digit year range", () => {
    expect(() => addWorkingDays("9999-12-30", 1, noHolidays)).toThrow(
      RangeError,
    );
    expect(() => startOfWorkWeek("9999-12-31")).toThrow(RangeError);
    expect(() => endOfWorkWeek("9999-12-31")).toThrow(RangeError);
    expect(() => addWorkingDays("0001-01-01", -1, noHolidays)).toThrow(
      RangeError,
    );
    expect(() => startOfWorkWeek("0001-01-01")).toThrow(RangeError);
    expect(() =>
      todayInBusinessTz(new Date("9999-12-31T21:00:00.000Z")),
    ).toThrow(RangeError);
  });
});

describe("host time-zone independence", () => {
  const moduleUrl = new URL("../../src/lib/time.ts", import.meta.url).href;
  const source = [
    "import * as time from " + JSON.stringify(moduleUrl) + ";",
    "const holidays = new Set(['2026-12-16', '2026-12-17']);",
    "console.log(JSON.stringify([",
    "time.todayInBusinessTz(new Date('2026-10-27T21:00:00.000Z')),",
    "time.addWorkingDays('2026-12-15', 1, holidays),",
    "time.workingDaysBetween('2026-12-15', '2026-12-20', holidays),",
    "time.workingDaysBetween('2011-12-30', '2012-01-05', holidays),",
    "time.startOfWorkWeek('2026-10-30'),",
    "time.endOfWorkWeek('2026-10-30'),",
    "time.deadlineInstant('2026-10-28', '00:00').toISOString()",
    "]));",
  ].join("\n");

  // Samoa skipped 30 December 2011 in its own calendar. Bahrain did not.
  test.each(["UTC", "America/New_York", "Pacific/Honolulu", "Pacific/Apia"])(
    "keeps the business results identical under host TZ=%s",
    (timezone) => {
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", "--input-type=module", "-e", source],
        {
          cwd: process.cwd(),
          env: { ...process.env, TZ: timezone },
          encoding: "utf8",
          timeout: 15_000,
        },
      );
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual([
        "2026-10-28",
        "2026-12-20",
        1,
        5,
        "2026-11-01",
        "2026-11-05",
        "2026-10-27T21:00:00.000Z",
      ]);
    },
    20_000,
  );
});
