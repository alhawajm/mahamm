import type { QueryClient, QueryKey } from "@tanstack/react-query";
import {
  isBoardDoneRecent,
  type ProjectBoardDto,
} from "../../lib/project-board";
import {
  projectTaskFiltersSchema,
  type ProjectTaskFilters,
} from "../../lib/projects";
import type { TaskDto } from "../../lib/tasks";

export const projectBoardKey = (actorId: string, projectId?: string) =>
  projectId === undefined
    ? (["project-board", actorId] as const)
    : (["project-board", actorId, projectId] as const);

type CachedBoard = ProjectBoardDto | null;
type BoardChange = {
  key: QueryKey;
  filters: ProjectTaskFilters;
  previous: ProjectBoardDto;
  projected: ProjectBoardDto;
  revision: number;
};

function replaceBoardTask(
  board: ProjectBoardDto,
  filters: ProjectTaskFilters,
  task: TaskDto,
  now: string,
): ProjectBoardDto {
  const visible =
    (!filters.ownerId || task.ownerId === filters.ownerId) &&
    (!filters.blocked || task.isBlocked) &&
    task.status !== "DROPPED" &&
    (task.status !== "DONE" ||
      (!filters.due &&
        !filters.blocked &&
        isBoardDoneRecent(
          task.completedAt ? new Date(task.completedAt) : null,
          new Date(now),
        )));
  return {
    ...board,
    now,
    project: {
      ...board.project,
      tasks: board.project.tasks.flatMap((entry) =>
        entry.id === task.id ? (visible ? [task] : []) : [entry],
      ),
    },
    moves: board.moves.flatMap((move) =>
      move.taskId === task.id
        ? visible
          ? [{ ...move, destinations: [] }]
          : []
        : [move],
    ),
  };
}

export function projectBoardMove(
  client: QueryClient,
  actorId: string,
  task: TaskDto & { projectId: string },
  project: (current: TaskDto, now: string) => TaskDto,
): BoardChange[] {
  const changes: BoardChange[] = [];
  for (const [key, board] of client.getQueriesData<CachedBoard>({
    queryKey: projectBoardKey(actorId, task.projectId),
  })) {
    if (
      !board ||
      board.actorId !== actorId ||
      board.project.id !== task.projectId
    )
      continue;
    const filters = projectTaskFiltersSchema.safeParse(key[3]);
    const current = board.project.tasks.find((entry) => entry.id === task.id);
    if (!filters.success || !current || current.status !== task.status)
      continue;
    const projected = client.setQueryData<CachedBoard>(
      key,
      replaceBoardTask(
        board,
        filters.data,
        project(current, board.now),
        board.now,
      ),
    );
    const revision = client.getQueryState(key)?.dataUpdateCount;
    if (projected && revision !== undefined)
      changes.push({
        key,
        filters: filters.data,
        previous: board,
        projected,
        revision,
      });
  }
  return changes;
}

/** Keep a newer read or eviction authoritative if it arrived after projection. */
export function settleBoardMove(
  client: QueryClient,
  changes: readonly BoardChange[],
  saved?: TaskDto,
) {
  for (const { key, filters, previous, projected, revision } of changes) {
    // An eviction can leave an open-only projection unchanged after optimistic closure.
    if (client.getQueryState(key)?.dataUpdateCount !== revision) continue;
    client.setQueryData<CachedBoard>(key, (current) => {
      if (current !== projected) return current;
      if (!saved) return previous;
      const now =
        saved.updatedAt > previous.now ? saved.updatedAt : previous.now;
      return replaceBoardTask(previous, filters, saved, now);
    });
  }
}

export async function evictBoardTask(
  client: QueryClient,
  actorId: string,
  taskId: string,
  projectId?: string,
) {
  const filter = { queryKey: projectBoardKey(actorId, projectId) };
  await client.cancelQueries(filter);
  client.setQueriesData<CachedBoard>(filter, (board) => {
    if (!board || board.actorId !== actorId) return board;
    return {
      ...board,
      project: {
        ...board.project,
        tasks: board.project.tasks.filter((task) => task.id !== taskId),
      },
      moves: board.moves.filter((move) => move.taskId !== taskId),
    };
  });
}

export async function clearBoardCache(
  client: QueryClient,
  actorId: string,
  projectId?: string,
  respondingKey?: QueryKey,
) {
  const filter = {
    queryKey: projectBoardKey(actorId, projectId),
    predicate: ({ queryKey }: { queryKey: QueryKey }) =>
      queryKey !== respondingKey,
  };
  await client.cancelQueries(filter);
  client.setQueriesData<CachedBoard>(filter, () => null);
}
