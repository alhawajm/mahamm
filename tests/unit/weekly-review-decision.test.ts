import { describe, expect, test } from "vitest";
import { weeklyReviewMutationSchema } from "../../src/lib/weekly-review-decision";

const submission = {
  weekStart: "2026-10-25",
  decisionId: "9C38A8E0-CC37-4A9E-A648-3C674021E681",
  taskId: "task-17",
  revision: "a".repeat(64),
};

describe("weekly review decision input", () => {
  test("normalizes an idempotency key and reuses the task drop reason validation", () => {
    expect(
      weeklyReviewMutationSchema.parse({
        ...submission,
        action: "DROP",
        reason: "  Already covered  ",
      }),
    ).toEqual({
      ...submission,
      decisionId: submission.decisionId.toLowerCase(),
      action: "DROP",
      reason: "Already covered",
    });
  });

  test("supports adding a helper and finishing the current review", () => {
    expect(
      weeklyReviewMutationSchema.parse({
        ...submission,
        action: "ADD_HELPER",
        helperId: "user-13",
      }),
    ).toMatchObject({ action: "ADD_HELPER", helperId: "user-13" });
    expect(
      weeklyReviewMutationSchema.parse({
        action: "FINISH",
        weekStart: submission.weekStart,
      }),
    ).toEqual({ action: "FINISH", weekStart: submission.weekStart });
  });

  test.each([
    { action: "DROP", reason: " " },
    { action: "DROP", reason: "a\u0000b" },
    { action: "NEW_DATE", dueDate: "2026-02-30" },
    { action: "HAND_OVER", ownerId: "" },
    { action: "ADD_HELPER", ownerId: "user-13" },
    { action: "ADD_HELPER", helperId: "" },
    { action: "ADD_HELPER", helperId: "user-13", weekStart: "2026-02-30" },
    { action: "FINISH" },
    { action: "NEW_DATE", dueDate: "2026-10-29", status: "DONE" },
    { action: "NEW_DATE", dueDate: "2026-10-29", revision: "yesterday" },
    { action: "COMPLETE" },
  ])("rejects invalid input %j", (command) => {
    expect(
      weeklyReviewMutationSchema.safeParse({ ...submission, ...command })
        .success,
    ).toBe(false);
  });
});
