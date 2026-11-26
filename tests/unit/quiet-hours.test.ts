import { expect, test } from "vitest";
import { canDeliverHeldPush, isTimeOfDay } from "../../src/lib/quiet-hours";
import { deadlineInstant } from "../../src/lib/time";

const date = "2026-10-28";

test.each([
  ["19:00", "07:00", "06:59", false],
  ["19:00", "07:00", "07:00", true],
  ["19:00", "07:00", "18:59", true],
  ["19:00", "07:00", "19:00", false],
  ["12:00", "14:30", "09:30", false],
  ["12:00", "14:30", "14:30", true],
  ["12:00", "12:00", "00:00", true],
  ["invalid", "12:00", "00:00", false],
  ["12:00", "invalid", "00:00", false],
])("held delivery with %s–%s at %s is %s", (start, end, time, expected) => {
  expect(
    canDeliverHeldPush(date, deadlineInstant(date, time), start, end),
  ).toBe(expected);
});

test.each([null, 7, "7:00", "24:00", "23:60", "07:00\n"])(
  "rejects noncanonical time %j",
  (value) => expect(isTimeOfDay(value)).toBe(false),
);
