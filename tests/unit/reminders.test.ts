import { expect, test } from "vitest";
import {
  handoffWorkingDays,
  overdueWorkingDays,
} from "../../src/lib/reminders";
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";

const holiday = new Set(["2026-10-25"]);
const today = "2026-10-27";
const created = deadlineInstant("2026-10-22", "23:55");

test("dates measure Bahrain working days from the latest handoff or creation", () => {
  expect(handoffWorkingDays(created, undefined, today, holiday)).toBe(2);
  expect(handoffWorkingDays(created, "2026-10-26", today, holiday)).toBe(1);
  expect(handoffWorkingDays(created, today, today, holiday)).toBe(0);
  expect(handoffWorkingDays(created, "2026-10-28", today, holiday)).toBe(0);
});

test("a task must pass its effective deadline before days late are counted", () => {
  const day = calendarDateToStorage(today);
  const older = calendarDateToStorage("2026-10-22");
  const now = deadlineInstant(today, "10:00");
  expect(overdueWorkingDays(day, "10:00", today, now, holiday)).toBeNull();
  expect(overdueWorkingDays(day, null, today, now, holiday)).toBeNull();
  expect(overdueWorkingDays(day, "09:59", today, now, holiday)).toBe(0);
  expect(overdueWorkingDays(older, null, today, now, holiday)).toBe(2);
});
