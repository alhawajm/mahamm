import { expect, test } from "vitest";
import {
  BOARD_STATUS_ORDER,
  boardMoveAction,
  boardMoveInputSchema,
  isBoardDoneRecent,
  type BoardMoveAction,
} from "../../src/lib/project-board";

test("Board uses exactly the lifecycle edges between its four columns", () => {
  const actions = BOARD_STATUS_ORDER.map((from) =>
    BOARD_STATUS_ORDER.map((to) => boardMoveAction(from, to)),
  );
  expect(actions).toEqual([
    [undefined, "START", undefined, "COMPLETE"],
    ["PAUSE", undefined, "SEND_FOR_REVIEW", "COMPLETE"],
    [undefined, "RETURN", undefined, "APPROVE"],
    ["REOPEN", undefined, undefined, undefined],
  ] satisfies readonly (readonly (BoardMoveAction | undefined)[])[]);
});

test("Board accepts only a strict lifecycle command matching the claimed move", () => {
  const start = {
    taskId: "work",
    from: "TODO",
    to: "IN_PROGRESS",
    command: { action: "START" },
  };
  expect(boardMoveInputSchema.parse(start).command).toEqual({
    action: "START",
    startAnyway: false,
  });
  expect(boardMoveInputSchema.safeParse({ ...start, version: 1 }).success).toBe(
    false,
  );
  expect(boardMoveInputSchema.safeParse({ ...start, to: "DONE" }).success).toBe(
    false,
  );
  expect(
    boardMoveInputSchema.safeParse({
      ...start,
      from: "IN_REVIEW",
      command: { action: "RETURN", comment: "  " },
    }).success,
  ).toBe(false);
  expect(
    boardMoveInputSchema.safeParse({
      ...start,
      to: "DROPPED",
      command: { action: "DROP", reason: "not a Board column" },
    }).success,
  ).toBe(false);
});

test("Done includes seven Bahrain calendar dates, including weekend days", () => {
  const now = new Date("2026-10-28T07:00:00.000Z");
  expect(isBoardDoneRecent(new Date("2026-10-21T21:00:00.000Z"), now)).toBe(
    true,
  );
  expect(isBoardDoneRecent(new Date("2026-10-21T20:59:59.999Z"), now)).toBe(
    false,
  );
  expect(isBoardDoneRecent(new Date("2026-10-23T18:00:00.000Z"), now)).toBe(
    true,
  );
  expect(isBoardDoneRecent(now, now)).toBe(true);
  expect(isBoardDoneRecent(new Date("2026-10-28T07:00:00.001Z"), now)).toBe(
    false,
  );
  expect(isBoardDoneRecent(null, now)).toBe(false);
});
