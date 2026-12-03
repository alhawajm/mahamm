"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MyDayApiError, taskApiError } from "../../../features/my-day/data";
import { projectBoardKey } from "../../../features/project-board/cache";
import { projectCacheKey } from "../../../features/projects/cache";
import { detailKey } from "../../../lib/task-detail-key";
import { teamKey } from "../../../features/team/cache";
import { weeklyReviewKey } from "../../../lib/weekly-review-key";
import { dayPlanKey } from "../../../lib/day-plan-key";
import { myDayKey } from "../../../lib/my-day-key";
import { overviewAttentionKey } from "../../../lib/overview-attention-key";
import {
  overviewAttentionActorHeader,
  overviewAttentionSchema,
  type OverviewAttentionData,
  type OverviewAttentionDecision,
} from "../../../lib/overview-attention";
import { taskDtoSchema } from "../../../lib/tasks";
import { deadlineInstant, workingDaysBetween } from "../../../lib/time";

export function useOverviewAttention(actorId: string, online: boolean) {
  return useQuery({
    queryKey: overviewAttentionKey(actorId),
    enabled: online,
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/overview/attention", {
        cache: "no-store",
        headers: { [overviewAttentionActorHeader]: actorId },
        signal,
      });
      if ([401, 403].includes(response.status)) return null;
      if (!response.ok) throw await taskApiError(response);
      const result = overviewAttentionSchema.parse(await response.json());
      return result.actorId === actorId ? result : null;
    },
  });
}

function withoutTask(data: OverviewAttentionData, taskId: string) {
  return { ...data, tasks: data.tasks.filter(({ id }) => id !== taskId) };
}

function optimisticDecision(
  data: OverviewAttentionData,
  decision: OverviewAttentionDecision,
) {
  const task = data.tasks.find(({ id }) => id === decision.taskId);
  if (!task || task.revision !== decision.revision) return data;
  if (decision.action === "DROP" || decision.action === "SPLIT")
    return withoutTask(data, task.id);
  if (decision.action === "NEW_DATE") {
    if (
      deadlineInstant(decision.dueDate, task.dueTime) >=
      new Date(data.updatedAt)
    )
      return withoutTask(data, task.id);
    const daysLate = workingDaysBetween(
      decision.dueDate,
      data.today,
      new Set(data.holidays),
    );
    return {
      ...data,
      tasks: data.tasks.map((row) =>
        row.id === task.id
          ? { ...row, dueDate: decision.dueDate, daysLate }
          : row,
      ),
    };
  }
  const owner = data.people.find(({ id }) => id === decision.ownerId);
  return owner
    ? {
        ...data,
        tasks: data.tasks.map((row) =>
          row.id === task.id ? { ...row, owner } : row,
        ),
      }
    : data;
}

export function useOverviewAttentionDecision(actorId: string) {
  const client = useQueryClient();
  const key = overviewAttentionKey(actorId);
  const exact = { queryKey: key, exact: true };
  return useMutation({
    gcTime: 0,
    mutationFn: async (decision: OverviewAttentionDecision) => {
      const response = await fetch("/api/overview/attention", {
        method: "POST",
        cache: "no-store",
        headers: {
          [overviewAttentionActorHeader]: actorId,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(decision),
      });
      if (!response.ok) throw await taskApiError(response);
      const task = taskDtoSchema.parse(await response.json());
      if (task.id !== decision.taskId || task.isPrivate)
        throw new MyDayApiError(404);
      return task.id;
    },
    onMutate: async (decision) => {
      await client.cancelQueries(exact);
      const previous = client.getQueryData<OverviewAttentionData | null>(key);
      if (!previous) return;
      const shown = client.setQueryData(key, () =>
        optimisticDecision(previous, decision),
      );
      return { previous, shown };
    },
    onError: async (error, decision, context) => {
      const status = error instanceof MyDayApiError ? error.status : 0;
      if (status === 401 || status === 403) {
        await client.cancelQueries({ queryKey: key });
        client.setQueriesData({ queryKey: key }, null);
        return;
      }
      if (status === 404) {
        await client.cancelQueries(exact);
        client.setQueryData<OverviewAttentionData | null>(
          key,
          (current) => current && withoutTask(current, decision.taskId),
        );
        void client.invalidateQueries({ queryKey: key });
        return;
      }
      if (context) {
        client.setQueryData<OverviewAttentionData | null>(key, (current) =>
          current === context.shown ? context.previous : current,
        );
      }
      if (status === 409) await client.invalidateQueries({ queryKey: key });
    },
    onSuccess: async (taskId) => {
      for (const queryKey of [
        myDayKey(actorId),
        dayPlanKey(actorId),
        teamKey(actorId),
        projectCacheKey(actorId),
        projectBoardKey(actorId),
        detailKey(actorId, taskId),
        weeklyReviewKey(actorId),
      ])
        void client.invalidateQueries({ queryKey });
      await client.invalidateQueries({ queryKey: key });
    },
  });
}
