import { describe, expect, test } from "vitest";
import { calendarQuickDates } from "../../src/components/ui/calendar-dates";

describe("calendar quick choices", () => {
  test("Tomorrow keeps Friday and a holiday instead of silently scheduling Sunday", () => {
    expect(calendarQuickDates("2026-10-29", ["2026-10-30"])).toEqual({
      today: "2026-10-29",
      tomorrow: "2026-10-30",
      thursday: "2026-10-29",
      nextWeek: "2026-11-01",
    });
  });

  test("a Sunday Next week choice is strictly future even when that Sunday is a holiday", () => {
    expect(calendarQuickDates("2026-11-01", ["2026-11-08"]).nextWeek).toBe(
      "2026-11-08",
    );
  });

  test.each([
    ["2026-10-26", "2026-10-29", "2026-11-01"],
    ["2026-10-30", "2026-11-05", "2026-11-01"],
  ])(
    "Thursday and Next week from %s follow work-week anchors without holiday shifts",
    (today, thursday, nextWeek) => {
      const dates = calendarQuickDates(today, [thursday, nextWeek]);
      expect(dates.thursday).toBe(thursday);
      expect(dates.nextWeek).toBe(nextWeek);
    },
  );

  test.each(["2026-02-30", "2026-2-03", "2026-10-29\n"])(
    "rejects malformed or nonexistent injected date %j",
    (today) => {
      expect(() => calendarQuickDates(today)).toThrow(RangeError);
    },
  );

  test("rejects invalid holiday input instead of rendering an unverified calendar", () => {
    expect(() => calendarQuickDates("2026-10-29", ["2026-02-30"])).toThrow(
      RangeError,
    );
  });
});
