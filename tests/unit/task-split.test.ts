import { expect, test } from "vitest";
import {
  isTaskOverdueForSplit,
  myDayTaskSplitSchema,
} from "../../src/lib/task-split";
import { calendarDateToStorage } from "../../src/lib/time";

test("validates and normalizes the split draft and receipt key", () => {
  const input = {
    title: "  Confirm one booking  ",
    dueDate: "2026-10-28",
    revision: "a".repeat(64),
    decisionId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
  };
  expect(myDayTaskSplitSchema.parse(input)).toEqual({
    ...input,
    title: "Confirm one booking",
    decisionId: input.decisionId.toLowerCase(),
  });
  for (const invalid of [
    { title: " \n " },
    { title: "invalid\u0000title" },
    { dueDate: null },
    { dueDate: "2026-11-31" },
    { revision: "wrong" },
    { decisionId: "not a UUID" },
    { ownerId: "someone-else" },
  ]) {
    expect(
      myDayTaskSplitSchema.safeParse({ ...input, ...invalid }).success,
    ).toBe(false);
  }
});

test("treats the Bahrain deadline as overdue only after it passes", () => {
  const date = calendarDateToStorage("2026-10-28");
  const now = new Date("2026-10-28T07:00:00.000Z");
  expect(isTaskOverdueForSplit(date, "09:59", now)).toBe(true);
  expect(isTaskOverdueForSplit(date, "10:00", now)).toBe(false);
  expect(isTaskOverdueForSplit(date, null, now)).toBe(false);
  expect(isTaskOverdueForSplit(null, null, now)).toBe(false);
  expect(
    isTaskOverdueForSplit(calendarDateToStorage("2026-10-27"), null, now),
  ).toBe(true);
});
