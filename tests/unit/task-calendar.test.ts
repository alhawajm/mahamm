import { expect, test } from "vitest";
import {
  taskCalendarMonthRange,
  taskCalendarMonthSchema,
} from "../../src/lib/task-calendar";

test("month ranges include the last day across leap years and supported date boundaries", () => {
  for (const [month, lastDay] of [
    ["0001-01", "31"],
    ["2027-02", "28"],
    ["2028-02", "29"],
    ["2027-04", "30"],
    ["9999-12", "31"],
  ]) {
    expect(taskCalendarMonthRange(month)).toEqual({
      first: `${month}-01`,
      last: `${month}-${lastDay}`,
    });
  }
});

test("calendar month syntax is canonical", () => {
  for (const invalid of [
    "0000-01",
    "2027-1",
    "2027-13",
    "2027-00",
    "2027-01-01",
    "2027-01\n",
  ]) {
    expect(taskCalendarMonthSchema.safeParse(invalid).success).toBe(false);
  }
});
