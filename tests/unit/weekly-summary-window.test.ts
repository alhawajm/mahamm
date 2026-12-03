import { expect, test } from "vitest";
import { weeklySummaryWindow } from "../../src/server/jobs/weekly-summary";

test.each([
  "2026-11-20T00:00:00Z",
  "2026-11-21T20:59:00Z",
  "2026-11-21T21:00:00Z",
  "2026-11-26T20:59:00Z",
])("assigns %s to the same Bahrain review week", (stamp) => {
  const now = new Date(stamp);
  expect(weeklySummaryWindow(now)).toEqual({
    now,
    weekStart: "2026-11-22",
    runKey: "summary:2026-11-22",
  });
});
