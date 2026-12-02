"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { inboxKey } from "../../lib/inbox-key";
import {
  myDayDecisionRulesHeader,
  myDayDtoSchema,
  type MyDay,
  type MyDayTask,
} from "../../lib/my-day";
import { myDayKey } from "../../lib/my-day-key";
import { overviewAttentionKey } from "../../lib/overview-attention-key";
import { detailKey } from "../../lib/task-detail-key";
import {
  taskWipActorHeader,
  type TaskBlockInput,
  type TaskStatusInput,
} from "../../lib/task-lifecycle";
import {
  myDayTaskSplitActorHeader,
  type MyDayTaskSplit,
} from "../../lib/task-split";
import { taskDtoSchema, type TaskDto } from "../../lib/tasks";
import { weeklyReviewKey } from "../../lib/weekly-review-key";
import { projectBoardKey } from "../project-board/cache";
import { lockProjectCache, projectCacheKey } from "../projects/cache";
import { teamKey } from "../team/cache";

export type MyDayAction =
  | TaskStatusInput
  | TaskBlockInput
  | { action: "SCHEDULE"; dueDate: string }
  | { action: "HAND_OVER"; ownerId: string }
  | ({ action: "SPLIT" } & MyDayTaskSplit);

export class MyDayApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string = "UNAVAILABLE",
  ) {
    super(code);
  }
}

export async function taskApiError(response: Response) {
  const value: unknown = await response.json().catch(() => null);
  const error =
    value && typeof value === "object" && "error" in value ? value.error : null;
  return new MyDayApiError(
    response.status,
    error &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "string"
      ? error.code
      : undefined,
  );
}

export function useMyDay(actorId: string, initialData?: MyDay) {
  const query = useQuery({
    queryKey: myDayKey(actorId),
    initialData,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/my-day", {
        signal,
        cache: "no-store",
        headers: { [myDayDecisionRulesHeader]: "1" },
      });
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw await taskApiError(response);
      const day = myDayDtoSchema.parse(await response.json());
      return day.actor.id === actorId ? day : null;
    },
  });
  return {
    ...query,
    data: query.data ?? undefined,
    isError: query.isError || query.data === null,
  };
}

const statusChanges = {
  START: "IN_PROGRESS",
  PAUSE: "TODO",
  COMPLETE: "DONE",
  SEND_FOR_REVIEW: "IN_REVIEW",
  APPROVE: "DONE",
  RETURN: "IN_PROGRESS",
  DROP: "DROPPED",
  REOPEN: "TODO",
} as const;

export function taskActionPatch(
  task: Pick<
    TaskDto,
    "requesterId" | "reviewerId" | "startedAt" | "isBlocked" | "blockedReason"
  >,
  input: MyDayAction,
  now: string,
): Partial<TaskDto> {
  switch (input.action) {
    case "SCHEDULE":
      return { dueDate: input.dueDate };
    case "HAND_OVER":
      return { ownerId: input.ownerId };
    case "SPLIT":
      return {
        status: "DROPPED",
        droppedAt: now,
        isBlocked: false,
        blockedReason: null,
        blockedSince: null,
      };
    case "BLOCK":
      return {
        isBlocked: true,
        blockedReason: input.reason,
        blockedSince: now,
      };
    case "UNBLOCK":
      return { isBlocked: false, blockedReason: null, blockedSince: null };
    default: {
      const status = statusChanges[input.action];
      const closing = status === "DONE" || status === "DROPPED";
      const reviewerId =
        input.action === "SEND_FOR_REVIEW"
          ? (input.reviewerId ?? task.requesterId)
          : task.reviewerId;
      return {
        status,
        completedAt: status === "DONE" ? now : null,
        startedAt:
          status === "IN_PROGRESS" ? (task.startedAt ?? now) : task.startedAt,
        isBlocked: closing ? false : task.isBlocked,
        blockedReason: closing ? null : task.blockedReason,
        ...(closing ? { blockedSince: null } : {}),
        droppedAt: input.action === "DROP" ? now : null,
        dropReason: input.action === "DROP" ? input.reason : null,
        reviewerId,
      };
    }
  }
}

function preview(task: MyDayTask, input: MyDayAction, day: MyDay): MyDayTask {
  const optimistic = { ...task, ...taskActionPatch(task, input, day.now) };
  const owner =
    optimistic.ownerId === task.ownerId
      ? task.owner
      : day.people.find(({ id }) => id === optimistic.ownerId);
  return owner
    ? {
        ...optimistic,
        owner,
        canReview: optimistic.reviewerId === day.actor.id,
      }
    : task;
}

function reconcile(day: MyDay, task: MyDayTask, saved: TaskDto): MyDayTask[] {
  const owner =
    saved.ownerId === task.ownerId
      ? task.owner
      : day.people.find(({ id }) => id === saved.ownerId);
  if (
    !owner ||
    (saved.ownerId !== day.actor.id &&
      saved.requesterId !== day.actor.id &&
      !(saved.status === "IN_REVIEW" && saved.reviewerId === day.actor.id))
  )
    return [];
  return [
    {
      ...task,
      owner,
      ownerId: saved.ownerId,
      status: saved.status,
      dueDate: saved.dueDate,
      dueTime: saved.dueTime,
      plannedDate: saved.plannedDate,
      reviewerId: saved.reviewerId,
      canReview: saved.reviewerId === day.actor.id,
      isBlocked: saved.isBlocked,
      blockedReason: saved.blockedReason,
      rolloverCount: saved.rolloverCount,
      startedAt: saved.startedAt,
      completedAt: saved.completedAt,
      lastActivityAt: saved.lastActivityAt,
    },
  ];
}

type Command = { id: string; input: MyDayAction };

export async function submitTaskAction(
  { id, input }: Command,
  actorId: string,
) {
  if (!navigator.onLine) throw new MyDayApiError(503);
  const base = `/api/tasks/${encodeURIComponent(id)}`;
  if (input.action === "SPLIT") {
    const body = {
      decisionId: input.decisionId,
      revision: input.revision,
      title: input.title,
      dueDate: input.dueDate,
    };
    const response = await fetch(`${base}/split`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [myDayTaskSplitActorHeader]: actorId,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw await taskApiError(response);
    return taskDtoSchema.parse(await response.json());
  }
  const edit = input.action === "SCHEDULE" || input.action === "HAND_OVER";
  const block = input.action === "BLOCK" || input.action === "UNBLOCK";
  const payload =
    input.action === "SCHEDULE"
      ? { dueDate: input.dueDate }
      : input.action === "HAND_OVER"
        ? { ownerId: input.ownerId }
        : input;
  const response = await fetch(
    edit ? base : base + (block ? "/block" : "/status"),
    {
      method: edit ? "PATCH" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(input.action === "START" &&
          input.pauseTaskId && { [taskWipActorHeader]: actorId }),
      },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) throw await taskApiError(response);
  return taskDtoSchema.parse(await response.json());
}

export function useMyDayAction(actorId: string) {
  const client = useQueryClient();
  const key = myDayKey(actorId);
  return useMutation({
    mutationFn: (command: Command) => submitTaskAction(command, actorId),
    onMutate: async ({ id, input }) => {
      await client.cancelQueries({ queryKey: key });
      const pausedId = input.action === "START" ? input.pauseTaskId : undefined;
      const previous = client
        .getQueryData<MyDay | null>(key)
        ?.tasks.filter((task) => task.id === id || task.id === pausedId);
      client.setQueryData<MyDay | null>(
        key,
        (current) =>
          current && {
            ...current,
            tasks: current.tasks.map((task) => {
              if (task.id === id) return preview(task, input, current);
              if (task.id === pausedId)
                return preview(task, { action: "PAUSE" }, current);
              return task;
            }),
          },
      );
      return { previous };
    },
    onError: (error, { id }, context) => {
      if (error instanceof MyDayApiError && error.status === 401) {
        client.setQueryData(key, null);
      } else {
        const missing = error instanceof MyDayApiError && error.status === 404;
        const previous = context?.previous ?? [];
        client.setQueryData<MyDay | null>(
          key,
          (current) =>
            current && {
              ...current,
              tasks: current.tasks
                .filter((task) => !missing || task.id !== id)
                .map(
                  (task) =>
                    previous.find((item) => item.id === task.id) ?? task,
                ),
            },
        );
      }
    },
    onSuccess: (saved, { id, input }) => {
      client.setQueryData<MyDay | null>(key, (current) => {
        if (!current) return current;
        return {
          ...current,
          tasks: current.tasks.flatMap((task) =>
            task.id === id ? reconcile(current, task, saved) : [task],
          ),
        };
      });
      void lockProjectCache(client).then(async (release) => {
        try {
          void client.invalidateQueries({ queryKey: projectBoardKey(actorId) });
          await client.invalidateQueries({
            queryKey: projectCacheKey(actorId),
          });
        } finally {
          release();
        }
      });
      void client.invalidateQueries({ queryKey: ["capture-context", actorId] });
      void client.invalidateQueries({ queryKey: inboxKey(actorId) });
      void client.invalidateQueries({ queryKey: teamKey(actorId) });
      void client.invalidateQueries({
        queryKey: overviewAttentionKey(actorId),
      });
      if (input.action === "SPLIT") {
        void client.invalidateQueries({ queryKey: detailKey(actorId, id) });
        void client.invalidateQueries({ queryKey: weeklyReviewKey(actorId) });
      }
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key });
    },
  });
}
