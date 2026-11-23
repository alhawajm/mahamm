import type {
  Active,
  ClientRect,
  DroppableContainer,
  DroppableContainers,
  SensorContext,
  UniqueIdentifier,
} from "@dnd-kit/core";
import { expect, test, vi } from "vitest";
import {
  boardCollision,
  boardKeyboardCoordinates,
  type BoardDragData,
} from "../../src/features/project-board/drag";
import {
  BOARD_STATUS_ORDER,
  type BoardStatus,
} from "../../src/lib/project-board";

function rect(
  left: number,
  top: number,
  width: number,
  height: number,
): ClientRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  };
}

function fixture(board: BoardDragData, rtl = false) {
  const collisionRect = rect(rtl ? 370 : 10, 20, 60, 36);
  const active: Active = {
    id: "task",
    data: { current: { board } },
    rect: { current: { initial: collisionRect, translated: collisionRect } },
  };
  const lanes = BOARD_STATUS_ORDER.map((id, index): DroppableContainer => ({
    id,
    key: id,
    disabled: false,
    data: { current: undefined },
    node: { current: null },
    rect: { current: rect((rtl ? 3 - index : index) * 120, 0, 100, 200) },
  }));
  const containers = new Map(lanes.map((lane) => [lane.id, lane]));
  const all = () => [...containers.values()];
  const droppableContainers: DroppableContainers = Object.assign(containers, {
    toArray: all,
    getEnabled: () => all().filter((lane) => !lane.disabled),
    getNodeFor: (id: UniqueIdentifier | null | undefined) =>
      id === null || id === undefined
        ? undefined
        : (containers.get(id)?.node.current ?? undefined),
  });
  const droppableRects = new Map(
    lanes.flatMap(({ id, rect }) =>
      rect.current ? [[id, rect.current] as const] : [],
    ),
  );
  const context: SensorContext = {
    active,
    collisionRect,
    droppableContainers,
    droppableRects,
    activatorEvent: null,
    activeNode: null,
    collisions: null,
    draggableNodes: new Map(),
    draggingNode: null,
    draggingNodeRect: collisionRect,
    over: null,
    scrollableAncestors: [],
    scrollAdjustedTranslate: null,
  };
  function key(code: string, over?: BoardStatus) {
    const preventDefault = vi.fn();
    const overRect = over && droppableRects.get(over);
    const coordinates = boardKeyboardCoordinates(
      { code, preventDefault } as unknown as KeyboardEvent,
      {
        active: active.id,
        currentCoordinates: { x: collisionRect.left, y: collisionRect.top },
        context: {
          ...context,
          over:
            over && overRect
              ? {
                  id: over,
                  rect: overRect,
                  disabled: false,
                  data: { current: undefined },
                }
              : null,
        },
      },
    );
    return { coordinates, prevented: preventDefault.mock.calls.length > 0 };
  }
  function collisions(
    pointerCoordinates: { x: number; y: number } | null,
    drag = collisionRect,
  ) {
    return boardCollision({
      active,
      collisionRect: drag,
      droppableRects,
      droppableContainers: lanes,
      pointerCoordinates,
    }).map(({ id }) => id);
  }
  return { active, key, collisions, containers, droppableRects };
}

test.each([
  {
    rtl: false,
    move: "ArrowRight",
    back: "ArrowLeft",
    targetX: 140,
    sourceX: 20,
  },
  {
    rtl: true,
    move: "ArrowLeft",
    back: "ArrowRight",
    targetX: 260,
    sourceX: 380,
  },
])(
  "keyboard moves physically and can return to its source in RTL=$rtl",
  ({ rtl, move, back, targetX, sourceX }) => {
    const board = fixture(
      { from: "TODO", destinations: ["DONE", "IN_PROGRESS"] },
      rtl,
    );
    expect(board.key(move)).toEqual({
      coordinates: { x: targetX, y: 82 },
      prevented: true,
    });
    expect(board.collisions(null, rect(targetX, 82, 60, 36))[0]).toBe(
      "IN_PROGRESS",
    );
    expect(board.key(back, "IN_PROGRESS").coordinates).toEqual({
      x: sourceX,
      y: 82,
    });
    expect(board.key(back)).toEqual({
      coordinates: undefined,
      prevented: true,
    });
    expect(board.key("ArrowDown")).toEqual({
      coordinates: undefined,
      prevented: false,
    });
  },
);

test("keyboard skips forbidden, disabled and unmeasured lanes", () => {
  const board = fixture({
    from: "TODO",
    destinations: ["IN_PROGRESS", "DONE"],
  });
  const disabled = board.containers.get("IN_PROGRESS");
  if (disabled) disabled.disabled = true;
  expect(board.key("ArrowRight", "IN_REVIEW").coordinates).toEqual({
    x: 380,
    y: 82,
  });
  board.droppableRects.delete("DONE");
  expect(board.key("ArrowRight").coordinates).toBeUndefined();
});

test("pointer only lands inside an enabled, allowed lane", () => {
  const board = fixture({
    from: "TODO",
    destinations: ["IN_PROGRESS", "DONE"],
  });
  expect(board.collisions({ x: 150, y: 60 })).toEqual(["IN_PROGRESS"]);
  expect(board.collisions({ x: 12, y: 80 })).toEqual(["TODO"]);
  expect(board.collisions({ x: 280, y: 60 })).toEqual([]);
  expect(board.collisions({ x: 110, y: 60 })).toEqual([]);
  expect(board.collisions({ x: 150, y: 205 })).toEqual([]);
  const disabled = board.containers.get("IN_PROGRESS");
  if (disabled) disabled.disabled = true;
  expect(board.collisions({ x: 150, y: 60 })).toEqual([]);
  board.active.data.current = undefined;
  expect(board.collisions({ x: 12, y: 80 })).toEqual([]);
  expect(board.key("ArrowRight").coordinates).toBeUndefined();
});
