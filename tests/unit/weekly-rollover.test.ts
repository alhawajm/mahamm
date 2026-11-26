import { expect, test } from "vitest";
import { weeklyRolloverWindow } from "../../src/server/jobs/weekly-rollover";

test.each([
  ["Thursday", "2026-10-29T20:59:59.999Z"],
  ["Friday just before 00:05", "2026-10-29T21:04:59.999Z"],
  ["Saturday", "2026-10-30T21:00:00.000Z"],
  ["Sunday", "2026-11-01T07:00:00.000Z"],
])("rollover is not due on %s in Bahrain", (_description, iso) => {
  expect(weeklyRolloverWindow(new Date(iso))).toBeNull();
});

test.each([
  ["2026-10-29T21:05:00.000Z", "2026-10-29"],
  ["2026-10-30T20:59:59.999Z", "2026-10-29"],
  ["2026-12-31T21:05:00.000Z", "2026-12-31"],
])("Friday tick %s uses Thursday %s", (iso, weekEnd) => {
  const now = new Date(iso);
  expect(weeklyRolloverWindow(now)).toEqual({
    now,
    weekEnd,
    runKey: `rollover:${weekEnd}`,
  });
});
