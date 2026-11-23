import {
  KeyboardCode,
  closestCenter,
  pointerWithin,
  type Active,
  type ClientRect,
  type CollisionDetection,
  type KeyboardCoordinateGetter,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import type { BoardStatus } from "../../lib/project-board";

export type BoardDragData = { from: BoardStatus; destinations: BoardStatus[] };

function boardData(active: Active | null): BoardDragData | undefined {
  const data: { board?: BoardDragData } | undefined = active?.data.current;
  return data?.board;
}

function canLandIn(id: UniqueIdentifier, board: BoardDragData): boolean {
  return (
    id === board.from || board.destinations.some((status) => status === id)
  );
}

export const boardCollision: CollisionDetection = (args) => {
  const board = boardData(args.active);
  if (!board) return [];
  const eligible = {
    ...args,
    droppableContainers: args.droppableContainers.filter(
      ({ id, disabled }) => !disabled && canLandIn(id, board),
    ),
  };
  return args.pointerCoordinates
    ? pointerWithin(eligible)
    : closestCenter(eligible);
};

function centerX(rect: ClientRect): number {
  return rect.left + rect.width / 2;
}

export const boardKeyboardCoordinates: KeyboardCoordinateGetter = (
  event,
  { context },
) => {
  if (event.code !== KeyboardCode.Left && event.code !== KeyboardCode.Right)
    return;
  event.preventDefault();

  const { active, collisionRect, droppableContainers, droppableRects, over } =
    context;
  const board = boardData(active);
  if (!board || !collisionRect) return;

  const currentId = over && canLandIn(over.id, board) ? over.id : board.from;
  const currentCenter = centerX(droppableRects.get(currentId) ?? collisionRect);
  const direction = event.code === KeyboardCode.Right ? 1 : -1;
  let distance = Infinity;
  let target: ClientRect | undefined;
  for (const id of [board.from, ...board.destinations]) {
    const lane = droppableContainers.get(id);
    const rect = droppableRects.get(id);
    if (!lane || lane.disabled || !rect) continue;
    const offset = (centerX(rect) - currentCenter) * direction;
    if (offset > 0 && offset < distance) {
      target = rect;
      distance = offset;
    }
  }

  if (target) {
    return {
      x: centerX(target) - collisionRect.width / 2,
      y: target.top + (target.height - collisionRect.height) / 2,
    };
  }
};
