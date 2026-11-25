"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { z } from "zod";
import { inboxKey } from "../../lib/inbox-key";
import type { MyDay } from "../../lib/my-day";
import { myDayKey, myTasksKey } from "../../lib/my-day-key";
import type { MyTasks } from "../../lib/my-tasks";
import {
  taskChecklistResultSchema,
  taskCommentResultSchema,
  taskDetailDtoSchema,
  type TaskChecklistAction,
  type TaskCommentInput,
  type TaskDetailDto,
} from "../../lib/task-detail";
import {
  taskDtoSchema,
  taskIdentifierSchema,
  type TaskCreateInput,
  type TaskDto,
  type TaskUpdateInput,
} from "../../lib/tasks";
import {
  MyDayApiError,
  submitTaskAction,
  taskActionPatch,
  taskApiError,
  type MyDayAction,
} from "../my-day/data";
import type { ActionProblem } from "../my-day/task-dialogs";
import { removeCaptureTaskCache } from "../capture/cache";
import { evictBoardTask, projectBoardKey } from "../project-board/cache";
import { lockProjectCache, projectCacheKey } from "../projects/cache";
import { evictTeamTask, teamKey } from "../team/cache";

type DetailCommand =
  | { kind: "PATCH"; patch: TaskUpdateInput }
  | { kind: "ACTION"; input: MyDayAction }
  | { kind: "CHECKLIST"; input: TaskChecklistAction }
  | { kind: "COMMENT"; input: TaskCommentInput }
  | { kind: "DELETE" };
type DetailWrite = DetailCommand & { pendingId: string };
type DetailProblem = ActionProblem | "wipLimit";

const taskPath = (id: string) => `/api/tasks/${encodeURIComponent(id)}`;
const detailKey = (actorId: string, id: string) =>
  ["task-detail", actorId, id] as const;
const deletedSchema = z.object({ id: taskIdentifierSchema }).strict();

async function writeJson<T>(
  path: string,
  method: string,
  schema: z.ZodType<T>,
  input?: unknown,
) {
  const response = await fetch(path, {
    method,
    ...(input === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        }),
  });
  if (!response.ok) throw await taskApiError(response);
  return schema.parse(await response.json());
}

async function readDetail(actorId: string, id: string, signal?: AbortSignal) {
  const response = await fetch(`${taskPath(id)}/detail`, {
    signal,
    cache: "no-store",
  });
  if ([401, 403, 404].includes(response.status)) return null;
  if (!response.ok) throw await taskApiError(response);
  const detail = taskDetailDtoSchema.parse(await response.json());
  return detail.actor.id === actorId && detail.task.id === id ? detail : null;
}

export function useTaskDetail(
  actorId: string,
  id: string,
  initialData: TaskDetailDto | undefined,
  enabled: boolean,
) {
  const client = useQueryClient();
  return useQuery({
    queryKey: detailKey(actorId, id),
    initialData,
    enabled,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const detail = await readDetail(actorId, id, signal);
      if (!detail) {
        await evictBoardTask(client, actorId, id);
        void client.invalidateQueries({ queryKey: projectBoardKey(actorId) });
      }
      return detail;
    },
  });
}

function withTask(detail: TaskDetailDto, task: TaskDto) {
  const { people, owner, requester, reviewer, project, projects } = detail;
  const actorId = detail.actor.id;
  const participant = [task.ownerId, task.requesterId, task.creatorId].includes(
    actorId,
  );
  const mayEdit = participant || detail.permissions.changeOwner;
  const newOwner =
    owner.id === task.ownerId
      ? owner
      : people.find(({ id }) => id === task.ownerId);
  const newRequester =
    requester.id === task.requesterId
      ? requester
      : people.find(({ id }) => id === task.requesterId);
  return {
    ...detail,
    task,
    owner: newOwner ?? owner,
    requester: newRequester ?? requester,
    reviewer:
      reviewer?.id === task.reviewerId
        ? reviewer
        : (people.find(({ id }) => id === task.reviewerId) ?? null),
    project:
      project?.id === task.projectId
        ? project
        : (projects.find(({ id }) => id === task.projectId) ?? null),
    closedBy:
      task.completedAt === detail.task.completedAt
        ? detail.closedBy
        : task.completedAt
          ? detail.actor
          : null,
    permissions: {
      ...detail.permissions,
      edit: detail.permissions.edit && mayEdit,
      transition: detail.permissions.transition && mayEdit,
      changeOwner: detail.permissions.changeOwner && !task.isPrivate,
      privacy:
        task.ownerId === actorId &&
        (task.isPrivate || task.creatorId === actorId),
      review: task.reviewerId === actorId,
    },
  };
}

function optimistic(
  detail: TaskDetailDto,
  command: DetailWrite,
): TaskDetailDto {
  switch (command.kind) {
    case "PATCH":
      return withTask(detail, { ...detail.task, ...command.patch });
    case "ACTION":
      return withTask(detail, {
        ...detail.task,
        ...taskActionPatch(detail.task, command.input, detail.now),
      });
    case "COMMENT":
      return {
        ...detail,
        timeline: [
          ...detail.timeline,
          {
            kind: "comment",
            id: command.pendingId,
            author: detail.actor,
            body: command.input.body,
            createdAt: detail.now,
          },
        ],
      };
    case "CHECKLIST": {
      const input = command.input;
      switch (input.action) {
        case "ADD":
          return {
            ...detail,
            checklist: [
              ...detail.checklist,
              { id: command.pendingId, text: input.text.trim(), done: false },
            ],
          };
        case "TOGGLE":
          return {
            ...detail,
            checklist: detail.checklist.map((item) =>
              item.id === input.itemId ? { ...item, done: input.done } : item,
            ),
          };
        case "REORDER": {
          const items = new Map(
            detail.checklist.map((item) => [item.id, item]),
          );
          const checklist = input.itemIds.flatMap((id) => items.get(id) ?? []);
          return checklist.length === detail.checklist.length
            ? { ...detail, checklist }
            : detail;
        }
      }
      break;
    }
    case "DELETE":
      return detail;
  }
  return detail;
}

async function write(id: string, command: DetailCommand) {
  if (!navigator.onLine) throw new MyDayApiError(503, "OFFLINE");
  const path = taskPath(id);
  switch (command.kind) {
    case "PATCH":
      return {
        kind: "TASK",
        task: await writeJson(path, "PATCH", taskDtoSchema, command.patch),
      } as const;
    case "ACTION":
      return {
        kind: "TASK",
        task: await submitTaskAction({ id, input: command.input }),
      } as const;
    case "CHECKLIST":
      return {
        kind: "CHECKLIST",
        result: await writeJson(
          `${path}/checklist`,
          "POST",
          taskChecklistResultSchema,
          command.input,
        ),
      } as const;
    case "COMMENT":
      return {
        kind: "COMMENT",
        result: await writeJson(
          `${path}/comments`,
          "POST",
          taskCommentResultSchema,
          command.input,
        ),
      } as const;
    case "DELETE":
      await writeJson(path, "DELETE", deletedSchema);
      return { kind: "DELETED" } as const;
  }
}

function problemFor(error: unknown): DetailProblem {
  if (!navigator.onLine) return "offline";
  if (error instanceof MyDayApiError) {
    if (error.code === "OFFLINE") return "offline";
    if (error.code === "WIP_LIMIT") return "wipLimit";
    if ([401, 403, 404].includes(error.status)) return "noAccess";
    if (error.status === 409) return "changed";
  }
  return "couldNotSave";
}

function refreshRelated(
  client: ReturnType<typeof useQueryClient>,
  actorId: string,
  removedId?: string,
  removedTeamTask?: Pick<TaskDto, "id" | "ownerId">,
  movedBoardTask?: { id: string; projectId?: string },
) {
  if (removedId) {
    client.setQueryData<MyDay | null>(
      myDayKey(actorId),
      (day) =>
        day && {
          ...day,
          tasks: day.tasks.filter((task) => task.id !== removedId),
        },
    );
  }
  void client.invalidateQueries({ queryKey: myDayKey(actorId) });
  void client.invalidateQueries({ queryKey: inboxKey(actorId) });
  void client.invalidateQueries({ queryKey: ["capture-context", actorId] });
  const team = { queryKey: teamKey(actorId) };
  if (removedTeamTask) {
    void client.cancelQueries(team).then(() => {
      evictTeamTask(client, actorId, removedTeamTask);
      return client.invalidateQueries(team);
    });
  } else {
    void client.invalidateQueries(team);
  }
  const removeFromBoard = removedId ?? movedBoardTask?.id;
  const boardEviction = removeFromBoard
    ? evictBoardTask(
        client,
        actorId,
        removeFromBoard,
        removedId ? undefined : movedBoardTask?.projectId,
      )
    : undefined;
  void lockProjectCache(client).then(async (release) => {
    try {
      if (removedId) removeCaptureTaskCache(client, actorId, removedId);
      await boardEviction;
      void client.invalidateQueries({ queryKey: projectBoardKey(actorId) });
      await client.invalidateQueries({ queryKey: projectCacheKey(actorId) });
    } finally {
      release();
    }
  });
}

export function useTaskDetailWrite(actorId: string, id: string) {
  const client = useQueryClient();
  const key = detailKey(actorId, id);
  const inFlight = useRef(false);
  const mutation = useMutation({
    mutationFn: (command: DetailWrite) => write(id, command),
    onMutate: async (command) => {
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<TaskDetailDto | null>(key);
      if (previous) client.setQueryData(key, optimistic(previous, command));
      return { previous };
    },
    onError: (error, _command, context) => {
      if (error instanceof MyDayApiError && [401, 404].includes(error.status)) {
        client.setQueryData(key, null);
        refreshRelated(client, actorId, id, context?.previous?.task);
      } else if (context?.previous) {
        client.setQueryData<TaskDetailDto | null>(
          key,
          (current) => current && context.previous,
        );
      }
    },
    onSuccess: (reply, command, context) => {
      const { pendingId } = command;
      client.setQueryData<TaskDetailDto | null>(key, (detail) => {
        if (reply.kind === "DELETED") return null;
        if (!detail) return detail;
        if (reply.kind === "TASK") return withTask(detail, reply.task);
        const task = {
          ...detail.task,
          lastActivityAt: reply.result.lastActivityAt,
        };
        if (reply.kind === "CHECKLIST")
          return { ...detail, task, checklist: reply.result.checklist };
        const comment = reply.result.comment;
        const timeline = detail.timeline.filter(
          (entry) =>
            entry.id !== pendingId &&
            !(entry.kind === "comment" && entry.id === comment.id),
        );
        timeline.push(comment);
        timeline.sort(
          (left, right) =>
            left.createdAt.localeCompare(right.createdAt) ||
            left.id.localeCompare(right.id),
        );
        return { ...detail, task, timeline };
      });
      if (reply.kind === "COMMENT") {
        void client.invalidateQueries({ queryKey: myTasksKey(actorId) });
      } else {
        if (
          reply.kind === "DELETED" ||
          (reply.kind === "TASK" && reply.task.ownerId !== actorId)
        ) {
          client.setQueryData<MyTasks>(
            myTasksKey(actorId),
            (current) =>
              current && {
                ...current,
                tasks: current.tasks.filter((task) => task.id !== id),
              },
          );
        }
        const previous = context?.previous?.task;
        const removedFromTeam =
          previous &&
          !previous.isPrivate &&
          (reply.kind === "DELETED" ||
            (reply.kind === "TASK" &&
              (reply.task.isPrivate ||
                reply.task.ownerId !== previous.ownerId)));
        const lostBoardVisibility =
          reply.kind === "TASK" &&
          reply.task.isPrivate &&
          reply.task.ownerId !== actorId;
        const movedBoardTask =
          reply.kind === "TASK" &&
          (previous
            ? previous.projectId !== null &&
              previous.projectId !== reply.task.projectId
            : command.kind === "PATCH" && command.patch.projectId !== undefined)
            ? { id, projectId: previous?.projectId ?? undefined }
            : undefined;
        refreshRelated(
          client,
          actorId,
          reply.kind === "DELETED" || lostBoardVisibility ? id : undefined,
          removedFromTeam ? previous : undefined,
          movedBoardTask,
        );
      }
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key });
    },
  });
  async function run(
    command: DetailCommand,
  ): Promise<DetailProblem | undefined> {
    if (!navigator.onLine) return "offline";
    if (inFlight.current) return "changed";
    inFlight.current = true;
    try {
      await mutation.mutateAsync({
        ...command,
        pendingId: crypto.randomUUID(),
      });
    } catch (error) {
      return problemFor(error);
    } finally {
      inFlight.current = false;
    }
  }
  return { pending: mutation.isPending, run };
}

export function useDuplicateTask(actorId: string, sourceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: TaskCreateInput) => {
      const source = await readDetail(actorId, sourceId);
      if (!source) throw new MyDayApiError(404, "NOT_FOUND");
      return writeJson("/api/tasks", "POST", taskDtoSchema, {
        ...input,
        ownerId: actorId,
        isPrivate: input.isPrivate || source.task.isPrivate,
      });
    },
    onError: (error) => {
      if (error instanceof MyDayApiError && [401, 404].includes(error.status)) {
        const sourceKey = detailKey(actorId, sourceId);
        const source = client.getQueryData<TaskDetailDto | null>(sourceKey);
        client.setQueryData(sourceKey, null);
        refreshRelated(client, actorId, sourceId, source?.task);
      }
    },
    onSuccess: () => refreshRelated(client, actorId),
  });
}
