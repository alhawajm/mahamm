import { expect, test } from "vitest";
import {
  dayPlanInputSchema,
  dayPlanIsOverdue,
  dayPlanSuggestionReason,
  planHistoryDates,
  planPromptHideAt,
  usualCompletedTasks,
} from "../../src/lib/day-plan";

const today = "2026-10-28";
const morning = new Date("2026-10-28T07:00:00.000Z");
const noHolidays = new Set<string>();

test("the prompt uses Bahrain working days and an exclusive noon cutoff", () => {
  expect(planPromptHideAt(morning, noHolidays)).toBe(
    "2026-10-28T09:00:00.000Z",
  );
  expect(
    planPromptHideAt(new Date("2026-10-28T08:59:59.999Z"), noHolidays),
  ).toBe("2026-10-28T09:00:00.000Z");
  expect(
    planPromptHideAt(new Date("2026-10-28T09:00:00.000Z"), noHolidays),
  ).toBeNull();
  expect(
    planPromptHideAt(new Date("2026-10-30T07:00:00.000Z"), noHolidays),
  ).toBeNull();
  expect(planPromptHideAt(morning, new Set([today]))).toBeNull();
  expect(planPromptHideAt(morning, noHolidays, "10:30")).toBe(
    "2026-10-28T07:30:00.000Z",
  );
  expect(
    planPromptHideAt(new Date("2026-10-31T21:00:00.000Z"), noHolidays),
  ).toBe("2026-11-01T09:00:00.000Z");
});

test("forecast works forward from fully elapsed days after onboarding", () => {
  const holidays = new Set(["2026-10-22"]);
  const almostReady = planHistoryDates(
    today,
    new Date("2026-10-13T05:00:00Z"),
    holidays,
  );
  expect(almostReady).toHaveLength(9);
  expect(usualCompletedTasks(almostReady, almostReady)).toBeNull();
  const dates = planHistoryDates(
    today,
    new Date("2026-10-12T05:00:00Z"),
    holidays,
  );
  expect(dates).toEqual([
    "2026-10-13",
    "2026-10-14",
    "2026-10-15",
    "2026-10-18",
    "2026-10-19",
    "2026-10-20",
    "2026-10-21",
    "2026-10-25",
    "2026-10-26",
    "2026-10-27",
  ]);
  const endDates = dates.slice(5).flatMap((date) => [date, date, date]);
  expect(
    usualCompletedTasks(dates, [
      ...endDates,
      today,
      "2026-10-22",
      "2026-10-23",
    ]),
  ).toBe(1.5);
  expect(usualCompletedTasks(dates, [])).toBe(0);
  expect(usualCompletedTasks([...dates, "2026-10-11"], endDates)).toBe(0);
  expect(planHistoryDates(today, null, holidays)).toEqual([]);
  expect(
    planHistoryDates(today, new Date("2026-08-01T05:00:00Z"), holidays),
  ).toHaveLength(20);
});

test("effective deadlines and suggestion priorities use the same Bahrain calendar", () => {
  expect(dayPlanIsOverdue({ dueDate: today, dueTime: "10:00" }, morning)).toBe(
    false,
  );
  expect(dayPlanIsOverdue({ dueDate: today, dueTime: "09:59" }, morning)).toBe(
    true,
  );
  expect(
    dayPlanIsOverdue({ dueDate: "2026-10-27", dueTime: null }, morning),
  ).toBe(true);
  const ordinary = {
    dueDate: today,
    dueTime: null,
    status: "TODO",
    priority: "NORMAL",
  } as const;
  expect(
    dayPlanSuggestionReason(
      { ...ordinary, status: "IN_PROGRESS", dueDate: "2026-11-08" },
      today,
    ),
  ).toBe("IN_PROGRESS");
  expect(
    dayPlanSuggestionReason({ ...ordinary, priority: "URGENT" }, today),
  ).toBe("DUE_TODAY");
  expect(
    dayPlanSuggestionReason({ ...ordinary, dueDate: "2026-10-29" }, today),
  ).toBe("DUE_THIS_WEEK");
  expect(
    dayPlanSuggestionReason(
      { ...ordinary, dueDate: "2026-11-08", priority: "HIGH" },
      today,
    ),
  ).toBe("HIGH_PRIORITY");
  expect(
    dayPlanSuggestionReason({ ...ordinary, dueDate: "2026-11-08" }, today),
  ).toBeNull();
});

test("strict draft input uses one command per task and rejects extra powers", () => {
  const revised = { taskId: "task", updatedAt: morning.toISOString() };
  const draft = {
    actorId: "owner",
    date: today,
    submissionId: "c5fa67af-182f-4fc1-9fd1-492f419101cc",
    decisions: [
      { ...revised, action: "DROP", reason: "  Finished elsewhere  " },
    ],
    selections: [],
  };
  expect(dayPlanInputSchema.parse(draft).decisions).toEqual([
    { ...revised, action: "DROP", reason: "Finished elsewhere" },
  ]);
  for (const input of [
    { ...draft, actorId: undefined },
    { ...draft, selections: [revised] },
    { ...draft, decisions: [draft.decisions[0], draft.decisions[0]] },
    { ...draft, decisions: [{ ...revised, action: "TODAY", dueDate: today }] },
    { ...draft, decisions: [{ ...revised, action: "DROP", reason: " " }] },
    { ...draft, decisions: [{ ...revised, action: "START" }] },
    { ...draft, date: "2026-02-30" },
    { ...draft, submissionId: "insecure-forced-id" },
  ])
    expect(dayPlanInputSchema.safeParse(input).success).toBe(false);
});
