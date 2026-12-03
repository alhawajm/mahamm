import { describe, expect, test } from "vitest";
import {
  completionHistory,
  type CompletionEvent,
} from "../../src/lib/completion-history";
import { calendarDateToStorage } from "../../src/lib/time";

const completedAt = new Date("2026-10-20T07:00:00.000Z");
const updatedAt = new Date("2026-10-21T07:00:00.000Z");
const task = {
  ownerId: "current-owner",
  completedAt,
  dueDate: calendarDateToStorage("2026-10-25"),
  dueTime: null,
};

function event(
  type: string,
  data: unknown,
  createdAt = updatedAt,
): CompletionEvent {
  return { type, data, createdAt };
}

describe("completion history", () => {
  test("takes the current completion snapshot even if the task later changed", () => {
    const priorCompletion = event(
      "STATUS_CHANGED",
      {
        to: "DONE",
        completion: {
          ownerId: "previous-owner",
          deadlineAt: "2026-10-12T08:00:00.000Z",
        },
      },
      new Date("2026-10-11T07:00:00.000Z"),
    );
    const currentCompletion = event(
      "STATUS_CHANGED",
      {
        to: "DONE",
        completion: {
          ownerId: "finishing-owner",
          deadlineAt: "2026-10-20T07:00:00.000Z",
        },
      },
      completedAt,
    );
    expect(
      completionHistory(task, [
        priorCompletion,
        event("STATUS_CHANGED", { to: "IN_PROGRESS" }, completedAt),
        currentCompletion,
        event("DUE_CHANGED", { from: "2026-10-22", fromTime: null }),
        event("OWNER_CHANGED", { from: "new-owner" }),
      ]),
    ).toEqual({ ownerId: "finishing-owner", deadlineAt: completedAt });
  });

  test("a malformed snapshot never substitutes the current deadline or owner", () => {
    const invalid = event(
      "STATUS_CHANGED",
      { to: "DONE", completion: { ownerId: "", deadlineAt: "later" } },
      completedAt,
    );
    expect(completionHistory(task, [invalid])).toEqual({
      ownerId: null,
      deadlineAt: null,
    });
  });

  test("legacy completion uses the earliest later due-date and owner changes", () => {
    const events = [
      event("STATUS_CHANGED", { to: "DONE" }, completedAt),
      event("DUE_CHANGED", { from: "2026-10-20", fromTime: "09:30" }),
      event("OWNER_CHANGED", { from: "finishing-owner" }),
      event("DUE_CHANGED", { from: "2026-10-23", fromTime: "10:15" }),
    ];
    expect(completionHistory(task, events)).toEqual({
      ownerId: "finishing-owner",
      deadlineAt: new Date("2026-10-20T06:30:00.000Z"),
    });
  });

  test("legacy unchanged fields retain their stored values", () => {
    expect(completionHistory(task, [])).toEqual({
      ownerId: "current-owner",
      deadlineAt: new Date("2026-10-25T20:59:00.000Z"),
    });
    expect(
      completionHistory({ ...task, dueDate: null }, []).deadlineAt,
    ).toBeNull();
  });

  test("legacy same-instant edits do not establish whether they preceded completion", () => {
    const events = [
      event(
        "DUE_CHANGED",
        { from: "2026-10-20", fromTime: "10:00" },
        completedAt,
      ),
      event("OWNER_CHANGED", { from: "ambiguous-owner" }, completedAt),
    ];
    expect(completionHistory(task, events)).toEqual({
      ownerId: null,
      deadlineAt: null,
    });
  });

  test("legacy invalid versions and timed deadlines are unavailable", () => {
    const invalidFields = [
      event("DUE_CHANGED", { from: "yesterday" }),
      event("OWNER_CHANGED", {}),
    ];
    expect(completionHistory(task, invalidFields)).toEqual({
      ownerId: null,
      deadlineAt: null,
    });
    expect(
      completionHistory(task, [
        event("DUE_CHANGED", { from: "2026-10-20", fromTime: "30:00" }),
      ]).deadlineAt,
    ).toBeNull();
  });
});
