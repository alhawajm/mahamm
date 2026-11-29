import { describe, expect, it } from "vitest";
import { weeklyReviewPeriod } from "../../src/lib/weekly-review";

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
