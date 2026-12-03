import { expect, test } from "vitest";
import {
  eventPlanCreateInputSchema,
  eventStepDueDate,
} from "../../src/lib/event-plan";

test("dates use calendar offsets before snapping to the preceding working day", () => {
  const event = "2026-12-15";
  expect(eventStepDueDate(event, -56, new Set())).toBe("2026-10-20");
  expect(eventStepDueDate(event, 0, new Set())).toBe(event);
  expect(eventStepDueDate(event, 3, new Set())).toBe("2026-12-17");
  expect(
    eventStepDueDate(event, 4, new Set(["2026-12-17", "2026-12-16"])),
  ).toBe(event);
  expect(eventStepDueDate("2028-03-01", -1, new Set())).toBe("2028-02-29");
  expect(() => eventStepDueDate("0001-01-01", -1, new Set())).toThrow(
    RangeError,
  );
});

test("a template application requires a dated Event and each chosen item once", () => {
  const draft = {
    project: { type: "EVENT", name: "Gala", eventDate: "2026-12-15" },
    templateId: "standard",
    revision: "a".repeat(64),
    submissionId: "20f41fef-fb6f-4bf1-8866-1fd198b62ad3",
    owners: [],
  };
  expect(eventPlanCreateInputSchema.safeParse(draft).success).toBe(true);
  expect(
    eventPlanCreateInputSchema.safeParse({
      ...draft,
      project: { ...draft.project, eventDate: null },
    }).success,
  ).toBe(false);
  expect(
    eventPlanCreateInputSchema.safeParse({
      ...draft,
      project: { ...draft.project, type: "STANDARD" },
    }).success,
  ).toBe(false);
  expect(
    eventPlanCreateInputSchema.safeParse({
      ...draft,
      owners: [
        { itemId: "venue", ownerId: "sara" },
        { itemId: "venue", ownerId: "ali" },
      ],
    }).success,
  ).toBe(false);
});
