import { describe, expect, test } from "vitest";
import { weeklyReviewDecisionSchema } from "../../src/lib/weekly-review-decision";

const submission = {
  decisionId: "9C38A8E0-CC37-4A9E-A648-3C674021E681",
  taskId: "task-17",
  revision: "a".repeat(64),
};

describe("weekly review decision input", () => {
  test("normalizes an idempotency key and reuses the task drop reason validation", () => {
    expect(
      weeklyReviewDecisionSchema.parse({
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

  test.each([
    { action: "DROP", reason: " " },
    { action: "DROP", reason: "a\u0000b" },
    { action: "NEW_DATE", dueDate: "2026-02-30" },
    { action: "HAND_OVER", ownerId: "" },
    { action: "NEW_DATE", dueDate: "2026-10-29", status: "DONE" },
    { action: "NEW_DATE", dueDate: "2026-10-29", revision: "yesterday" },
    { action: "COMPLETE" },
  ])("rejects invalid input %j", (command) => {
    expect(
      weeklyReviewDecisionSchema.safeParse({ ...submission, ...command })
        .success,
    ).toBe(false);
  });
});
