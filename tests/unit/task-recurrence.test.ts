import { expect, test } from "vitest";
import {
  maximumRecurrenceWeeks,
  taskRecurrenceInputSchema,
  taskRecurrenceSchema,
} from "../../src/lib/task-recurrence";

const valid = { action: "SAVE", weekdays: [4, 0], everyNWeeks: 2 };

test("normalizes selected weekdays into calendar order", () => {
  expect(taskRecurrenceInputSchema.parse(valid)).toEqual({
    ...valid,
    weekdays: [0, 4],
  });
  expect(taskRecurrenceInputSchema.parse({ action: "STOP" })).toEqual({
    action: "STOP",
  });
});

test.each([
  { ...valid, weekdays: [] },
  { ...valid, weekdays: [0, 0] },
  { ...valid, weekdays: [0.5] },
  { ...valid, weekdays: [5] },
  { ...valid, everyNWeeks: 0 },
  { ...valid, everyNWeeks: maximumRecurrenceWeeks + 1 },
  { ...valid, ownerId: "untrusted" },
  { action: "STOP", weekdays: [0] },
])("rejects invalid recurrence input %j", (input) => {
  expect(taskRecurrenceInputSchema.safeParse(input).success).toBe(false);
});

test("the read contract permits stored weekend days while hiding inaccessible definitions", () => {
  const rule = { weekdays: [6], everyNWeeks: 1, nextDueDate: "2026-10-29" };
  expect(
    taskRecurrenceSchema.safeParse({ canManage: true, rule }).success,
  ).toBe(true);
  expect(
    taskRecurrenceSchema.safeParse({ canManage: false, rule }).success,
  ).toBe(false);
});
