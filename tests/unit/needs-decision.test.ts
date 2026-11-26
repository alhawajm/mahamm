import { expect, test } from "vitest";
import { acceptedTaskNeedsDecision } from "../../src/lib/needs-decision";

const day = {
  today: "2026-10-28",
  now: "2026-10-28T07:00:00.000Z",
  holidays: [],
};
const task = {
  status: "IN_PROGRESS" as const,
  rolloverCount: 0,
  dueDate: "2026-10-29",
  dueTime: null,
};

test("flags accepted work at the rollover threshold and clears the flag when it closes", () => {
  expect(acceptedTaskNeedsDecision({ ...task, rolloverCount: 2 }, day)).toBe(
    false,
  );
  const rolled = { ...task, rolloverCount: 3 };
  expect(acceptedTaskNeedsDecision(rolled, day)).toBe(true);
  for (const status of ["DONE", "DROPPED"] as const) {
    expect(
      acceptedTaskNeedsDecision(
        { ...rolled, status, dueDate: "2026-10-12" },
        day,
      ),
    ).toBe(false);
  }
});

test("uses Bahrain working days and holidays for the overdue threshold", () => {
  const late = { ...task, status: "IN_REVIEW" as const, dueDate: "2026-10-21" };
  expect(acceptedTaskNeedsDecision(late, day)).toBe(true);
  expect(
    acceptedTaskNeedsDecision({ ...late, dueDate: "2026-10-22" }, day),
  ).toBe(false);
  expect(
    acceptedTaskNeedsDecision(late, { ...day, holidays: ["2026-10-26"] }),
  ).toBe(false);
});

test("uses configured thresholds and waits until the effective deadline has passed", () => {
  const context = {
    ...day,
    decisionRules: { rolloverCount: 7, overdueWorkingDays: 0 },
  };
  expect(
    acceptedTaskNeedsDecision({ ...task, rolloverCount: 6 }, context),
  ).toBe(false);
  expect(
    acceptedTaskNeedsDecision({ ...task, rolloverCount: 7 }, context),
  ).toBe(true);
  expect(acceptedTaskNeedsDecision({ ...task, dueDate: null }, context)).toBe(
    false,
  );
  expect(
    acceptedTaskNeedsDecision(
      { ...task, dueDate: day.today, dueTime: "10:00" },
      context,
    ),
  ).toBe(false);
  expect(
    acceptedTaskNeedsDecision(
      { ...task, dueDate: day.today, dueTime: "09:59" },
      context,
    ),
  ).toBe(true);
});
