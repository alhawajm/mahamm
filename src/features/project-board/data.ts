"use client";

import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { ZodType } from "zod";
import { inboxKey } from "../../lib/inbox-key";
import { myDayKey } from "../../lib/my-day-key";
import { overviewAttentionKey } from "../../lib/overview-attention-key";
import {
  boardMoveInputSchema,
  projectBoardDtoSchema,
  type BoardMoveRequest,
  type ProjectBoardDto,
} from "../../lib/project-board";
import { projectViewDtoSchema, type ProjectView } from "../../lib/project-view";
import {
  projectTaskFiltersSchema,
  type ProjectTaskFilters,
} from "../../lib/projects";
import { taskWipActorHeader } from "../../lib/task-lifecycle";
import { taskDtoSchema, type TaskDto } from "../../lib/tasks";
import { MyDayApiError, taskActionPatch, taskApiError } from "../my-day/data";
import { lockProjectCache, projectCacheKey } from "../projects/cache";
import { teamKey } from "../team/cache";
import {
  clearBoardCache,
  evictBoardTask,
  projectBoardKey,
  projectBoardMove,
  settleBoardMove,
} from "./cache";

const viewEndpoint = "/api/me/project-view";
const boardEndpoint = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/board`;
const authorizationFailure = (status: number) =>
  [401, 403, 404].includes(status);

async function request(path: string, options?: RequestInit) {
  try {
    return await fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      ...options,
    });
  } catch (error) {
    if (options?.signal?.aborted) throw error;
    throw new MyDayApiError(503);
  }
}

async function result<T>(response: Response, schema: ZodType<T>): Promise<T> {
  if (!response.ok) throw await taskApiError(response);
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new MyDayApiError(502);
  return parsed.data;
}

function jsonRequest(
  method: "POST" | "PATCH",
  body: unknown,
  headers?: Record<string, string>,
): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  };
}

export function useProjectBoard(
  actorId: string,
  projectId: string,
  filters: ProjectTaskFilters,
  initialData: ProjectBoardDto | undefined,
  enabled: boolean,
) {
  const client = useQueryClient();
  const stale = (board: ProjectBoardDto) =>
    board.actorId !== actorId || board.project.id !== projectId;
  return useQuery({
    queryKey: [...projectBoardKey(actorId, projectId), filters],
    enabled,
    initialData:
      !filters.ownerId &&
      !filters.blocked &&
      !filters.due &&
      initialData &&
      !stale(initialData)
        ? initialData
        : undefined,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    queryFn: async ({ signal, queryKey }) => {
      const parsed = projectTaskFiltersSchema.safeParse(filters);
      if (!parsed.success) throw new MyDayApiError(400, "INVALID_INPUT");
      const search = new URLSearchParams();
      if (parsed.data.ownerId) search.set("ownerId", parsed.data.ownerId);
      if (parsed.data.due) search.set("due", parsed.data.due);
      if (parsed.data.blocked) search.set("blocked", "true");
      const path = search.size
        ? `${boardEndpoint(projectId)}?${search}`
        : boardEndpoint(projectId);
      const response = await request(path, { signal });
      if (authorizationFailure(response.status)) {
        await clearBoardCache(
          client,
          actorId,
          response.status === 404 ? projectId : undefined,
          queryKey,
        );
        return null;
      }
      const board = await result(response, projectBoardDtoSchema);
      if (!stale(board)) return board;
      await clearBoardCache(client, actorId, undefined, queryKey);
      return null;
    },
  });
}

export function useProjectView(actorId: string, initialView: ProjectView) {
  const client = useQueryClient();
  const key = ["project-view", actorId] as const;
  const scope = { mutationKey: key, exact: true };
  const pending = useIsMutating(scope) > 0;
  const query = useQuery({
    queryKey: key,
    initialData: initialView,
    enabled: !pending,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await request(viewEndpoint, { signal });
      return authorizationFailure(response.status)
        ? null
        : (await result(response, projectViewDtoSchema)).projectView;
    },
  });
  const view = query.data ?? (query.data === null ? "LIST" : initialView);
  const mutation = useMutation({
    mutationKey: key,
    mutationFn: async (projectView: ProjectView) =>
      (
        await result(
          await request(viewEndpoint, jsonRequest("PATCH", { projectView })),
          projectViewDtoSchema,
        )
      ).projectView,
    onMutate: async (next) => {
      if (!navigator.onLine) throw new MyDayApiError(503);
      await client.cancelQueries({ queryKey: key, exact: true });
      const previous = client.getQueryData<ProjectView | null>(key);
      if (previous === null) throw new MyDayApiError(401, "UNAUTHENTICATED");
      client.setQueryData(key, next);
      return { previous: previous ?? initialView };
    },
    onError: (error, _next, context) => {
      if (error instanceof MyDayApiError && authorizationFailure(error.status))
        client.setQueryData(key, null);
      else if (context) client.setQueryData(key, context.previous);
    },
    onSuccess: (saved) => {
      client.setQueryData(key, saved);
    },
  });

  function setView(next: ProjectView) {
    if (client.isMutating(scope) > 0) return;
    if (next === view) mutation.reset();
    else mutation.mutate(next);
  }

  return {
    view,
    setView,
    pending,
    error: mutation.error,
    retry: () => {
      if (mutation.variables) setView(mutation.variables);
    },
  };
}

type Move = { input: BoardMoveRequest; task: TaskDto };

export function useMoveBoardTask(actorId: string, projectId: string) {
  const client = useQueryClient();
  const board = { queryKey: projectBoardKey(actorId, projectId) };
  return useMutation({
    mutationKey: board.queryKey,
    mutationFn: async ({ input }: Move) => {
      const { command } = input;
      const response = await request(
        boardEndpoint(projectId),
        jsonRequest(
          "POST",
          input,
          command.action === "START" && command.pauseTaskId
            ? { [taskWipActorHeader]: actorId }
            : undefined,
        ),
      );
      const saved = await result(response, taskDtoSchema);
      if (
        saved.acceptance !== "ACCEPTED" ||
        (saved.isPrivate && saved.ownerId !== actorId)
      )
        throw new MyDayApiError(404, "NOT_FOUND");
      if (
        saved.id !== input.taskId ||
        saved.projectId !== projectId ||
        saved.status !== input.to
      )
        throw new MyDayApiError(502);
      return saved;
    },
    onMutate: async ({ input, task }: Move) => {
      if (!navigator.onLine) throw new MyDayApiError(503);
      const parsed = boardMoveInputSchema.safeParse(input);
      if (
        !parsed.success ||
        task.id !== input.taskId ||
        task.projectId !== projectId ||
        task.status !== input.from
      )
        throw new MyDayApiError(400, "INVALID_INPUT");
      const release = await lockProjectCache(client);
      try {
        await client.cancelQueries(board);
        const changes = projectBoardMove(
          client,
          actorId,
          { ...task, projectId },
          (current, now) => ({
            ...current,
            ...taskActionPatch(current, parsed.data.command, now),
          }),
        );
        return { changes, release };
      } catch (error) {
        release();
        throw error;
      }
    },
    onError: async (error, { input }, context) => {
      if (error instanceof MyDayApiError && error.status === 401)
        await clearBoardCache(client, actorId);
      else if (error instanceof MyDayApiError && error.status === 404)
        await evictBoardTask(client, actorId, input.taskId, projectId);
      else if (context) settleBoardMove(client, context.changes);
    },
    onSuccess: async (saved, _variables, context) => {
      if (!context) return;
      await client.cancelQueries(board);
      settleBoardMove(client, context.changes, saved);
    },
    onSettled: async (_saved, error, { input }, context) => {
      try {
        const refreshed = Promise.all(
          [
            board.queryKey,
            projectCacheKey(actorId),
            ["task-detail", actorId, input.taskId],
            myDayKey(actorId),
            overviewAttentionKey(actorId),
            teamKey(actorId),
            inboxKey(actorId),
            ["capture-context", actorId],
          ].map((queryKey) => client.invalidateQueries({ queryKey })),
        );
        if (error) void refreshed.catch(() => undefined);
        else await refreshed;
      } finally {
        context?.release();
      }
    },
  });
}
