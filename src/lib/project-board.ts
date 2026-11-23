import { z } from "zod";
import { projectDetailDtoSchema } from "./projects";
import {
  taskStatusInputSchema,
  taskStatusTransitions,
  type TaskStatusInput,
} from "./task-lifecycle";
import { taskIdentifierSchema } from "./tasks";
import { addCalendarDays, todayInBusinessTz } from "./time";

export const BOARD_STATUS_ORDER = [
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "DONE",
] as const;
export const boardStatusSchema = z.enum(BOARD_STATUS_ORDER);
export type BoardStatus = z.infer<typeof boardStatusSchema>;
export type BoardMoveAction = Exclude<TaskStatusInput["action"], "DROP">;

const lifecycleActions = Object.keys(
  taskStatusTransitions,
) as TaskStatusInput["action"][];

export function boardMoveAction(
  from: BoardStatus,
  to: BoardStatus,
): BoardMoveAction | undefined {
  for (const action of lifecycleActions) {
    if (action === "DROP") continue;
    const transition = taskStatusTransitions[action];
    const sources: readonly string[] = transition.from;
    if (transition.to === to && sources.includes(from)) return action;
  }
}

export function isBoardDoneRecent(
  completedAt: Date | null,
  now: Date,
): boolean {
  return (
    completedAt !== null &&
    completedAt.getTime() <= now.getTime() &&
    todayInBusinessTz(completedAt) >=
      addCalendarDays(todayInBusinessTz(now), -6)
  );
}

export const projectBoardDtoSchema = z
  .object({
    actorId: taskIdentifierSchema,
    now: z.iso.datetime(),
    project: projectDetailDtoSchema,
    moves: z.array(
      z
        .object({
          taskId: taskIdentifierSchema,
          destinations: z.array(boardStatusSchema),
        })
        .strict(),
    ),
  })
  .strict();

export const boardMoveInputSchema = z
  .object({
    taskId: taskIdentifierSchema,
    from: boardStatusSchema,
    to: boardStatusSchema,
    command: taskStatusInputSchema,
  })
  .strict()
  .refine(
    ({ from, to, command }) => boardMoveAction(from, to) === command.action,
  );

export type ProjectBoardDto = z.infer<typeof projectBoardDtoSchema>;
export type BoardMoveInput = z.infer<typeof boardMoveInputSchema>;
export type BoardMoveRequest = z.input<typeof boardMoveInputSchema>;
