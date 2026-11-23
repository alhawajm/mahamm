import type { Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  BOARD_STATUS_ORDER,
  boardMoveAction,
  boardMoveInputSchema,
  isBoardDoneRecent,
  type BoardStatus,
  type ProjectBoardDto,
} from "../../lib/project-board";
import {
  projectIdentifierSchema,
  projectTaskFiltersSchema,
} from "../../lib/projects";
import { taskStatusPermission } from "../../lib/task-lifecycle";
import { taskDto } from "../../lib/tasks";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { readProjectDetail } from "./projects";
import {
  ProjectError,
  projectActor,
  projectInstant,
  projectTransaction,
  type ProjectDatabase,
} from "./project-transaction";
import { applyTaskStatus } from "./task-lifecycle";
import {
  TaskError,
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

function isBoardTask(
  task: Task,
  now: Date,
): task is Task & { status: BoardStatus } {
  return (
    task.status !== "DROPPED" &&
    (task.status !== "DONE" || isBoardDoneRecent(task.completedAt, now))
  );
}

export async function getProjectBoard(
  database: ProjectDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<ProjectBoardDto> {
  const parsed = projectTaskFiltersSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const now = projectInstant(clock);
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    const { project, tasks } = await readProjectDetail(
      transaction,
      current,
      id,
      parsed.data,
      now,
    );
    const board = tasks.filter((task) => isBoardTask(task, now));
    return {
      actorId: current.id,
      now: now.toISOString(),
      project: { ...project, tasks: board.map(taskDto) },
      moves: board.map((task) => ({
        taskId: task.id,
        destinations: BOARD_STATUS_ORDER.filter((to) => {
          const action = boardMoveAction(task.status, to);
          return (
            action !== undefined &&
            can(current, taskStatusPermission(action, task.acceptance), task)
          );
        }),
      })),
    };
  });
}

export async function moveProjectBoardTask(
  database: TaskDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<Task> {
  const project = projectIdentifierSchema.safeParse(id);
  const parsed = boardMoveInputSchema.safeParse(input);
  if (!project.success || !parsed.success) throw new TaskError("INVALID_INPUT");
  const now = taskInstant(clock);
  const { taskId, from, command } = parsed.data;
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await transaction.task.findFirst({
      where: {
        AND: [
          visibleTasksWhere(current),
          { id: taskId, projectId: project.data, acceptance: "ACCEPTED" },
        ],
      },
    });
    if (!task) throw new TaskError("NOT_FOUND");
    if (task.status !== from || !isBoardTask(task, now))
      throw new TaskError("CONFLICT");
    return applyTaskStatus(transaction, current, task, command, now);
  });
}
