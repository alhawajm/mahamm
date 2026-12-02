"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import type { Role } from "../../generated/prisma/client";
import { dayPlanKey } from "../../lib/day-plan-key";
import { myDayKey, myTasksKey } from "../../lib/my-day-key";
import { overviewAttentionKey } from "../../lib/overview-attention-key";
import { detailKey } from "../../lib/task-detail-key";
import { taskSplitCapabilityHeader } from "../../lib/task-split";
import {
  weeklyReviewActorHeader,
  weeklyReviewModeHeader,
  weeklyReviewSchema,
  type WeeklyReviewData,
} from "../../lib/weekly-review";
import type { WeeklyReviewMutation } from "../../lib/weekly-review-decision";
import { weeklyReviewKey } from "../../lib/weekly-review-key";
import { MyDayApiError, taskApiError } from "../my-day/data";
import { projectBoardKey } from "../project-board/cache";
import { projectCacheKey } from "../projects/cache";
import { teamKey } from "../team/cache";

type Viewer = { actorId: string; actorRole: Role; presenting: boolean };

function reviewMode(presenting: boolean) {
  return presenting ? "presentation" : "workspace";
}

function projectionKey({ actorId, actorRole, presenting }: Viewer) {
  return [
    ...weeklyReviewKey(actorId),
    actorRole,
    reviewMode(presenting),
  ] as const;
}

function projectionHeaders(actorId: string, presenting: boolean) {
  return {
    [weeklyReviewActorHeader]: actorId,
    [weeklyReviewModeHeader]: reviewMode(presenting),
    [taskSplitCapabilityHeader]: "1",
  };
}

export function useWeeklyReview({
  actorId,
  actorRole,
  presenting,
  initialData,
}: Viewer & {
  initialData?: WeeklyReviewData;
}) {
  const pathname = usePathname();
  const active = pathname === (presenting ? "/review/present" : "/review");
  const query = useQuery({
    queryKey: projectionKey({ actorId, actorRole, presenting }),
    initialData:
      initialData?.actorId === actorId && initialData.presenting === presenting
        ? initialData
        : undefined,
    enabled: active,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: false,
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/review", {
        cache: "no-store",
        credentials: "same-origin",
        headers: projectionHeaders(actorId, presenting),
        signal,
      });
      // Authorization changes replace the previous projection; network failures do not.
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw new Error("Weekly review read failed.");
      const data = weeklyReviewSchema.parse(await response.json());
      return data.actorId === actorId && data.presenting === presenting
        ? data
        : null;
    },
  });
  const { refetch } = query;
  useEffect(() => {
    if (!active) return;
    const reconnect = () => {
      // Replace a read that was still in flight when the connection went away.
      void refetch();
    };
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, [active, refetch]);
  return query;
}

function removeReviewTask(data: WeeklyReviewData, taskId: string) {
  const due = data.dueThisWeek.find(({ id }) => id === taskId);
  return {
    ...data,
    completed: data.completed.filter(({ id }) => id !== taskId),
    decisions: data.decisions.filter(({ id }) => id !== taskId),
    blocked: data.blocked.filter(({ id }) => id !== taskId),
    dueThisWeek: data.dueThisWeek.filter(({ id }) => id !== taskId),
    load: due
      ? {
          total: Math.max(0, data.load.total - 1),
          people: data.load.people.map(({ person, count }) => ({
            person,
            count: person.id === due.owner.id ? Math.max(0, count - 1) : count,
          })),
        }
      : data.load,
  };
}

function optimistic(data: WeeklyReviewData, change: WeeklyReviewMutation) {
  if (data.period.weekStart !== change.weekStart || change.action === "FINISH")
    return data;
  const { action, taskId } = change;
  if (action === "DROP" || action === "SPLIT")
    return removeReviewTask(data, taskId);
  if (action === "ADD_HELPER") {
    return {
      ...data,
      blocked: data.blocked.map((task) =>
        task.id === taskId && !task.helperIds.includes(change.helperId)
          ? { ...task, helperIds: [...task.helperIds, change.helperId] }
          : task,
      ),
    };
  }
  if (action === "NEW_DATE") {
    return {
      ...data,
      decisions: data.decisions.map((task) =>
        task.id === taskId ? { ...task, dueDate: change.dueDate } : task,
      ),
    };
  }
  const owner = data.people.find(({ id }) => id === change.ownerId);
  if (!owner) return data;
  return {
    ...data,
    decisions: data.decisions.map((task) =>
      task.id === taskId ? { ...task, owner } : task,
    ),
  };
}

export function useWeeklyReviewWrite(viewer: Viewer) {
  const { actorId, presenting } = viewer;
  const client = useQueryClient();
  const key = projectionKey(viewer);
  const review = { queryKey: weeklyReviewKey(actorId) };
  return useMutation({
    mutationFn: async (change: WeeklyReviewMutation) => {
      const response = await fetch("/api/review", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        headers: {
          ...projectionHeaders(actorId, presenting),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(change),
      });
      if (!response.ok) throw await taskApiError(response);
    },
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: key, exact: true });
      const previous = client.getQueryData<WeeklyReviewData | null>(key);
      if (!previous) return;
      const shown = client.setQueryData(key, optimistic(previous, change));
      return { previous, shown };
    },
    onError: async (error, change, context) => {
      const status = error instanceof MyDayApiError ? error.status : 0;
      if (status === 401) {
        await client.cancelQueries(review);
        client.setQueriesData(review, null);
        return;
      }
      if (status === 404 && change.action !== "FINISH") {
        await client.cancelQueries(review);
        client.setQueriesData<WeeklyReviewData | null>(
          review,
          (data) => data && removeReviewTask(data, change.taskId),
        );
      } else if (context) {
        client.setQueryData(key, (current) =>
          current === context.shown ? context.previous : current,
        );
      }
      if ([403, 404, 409].includes(status))
        void client.invalidateQueries(review);
    },
    onSuccess: async (_reply, change) => {
      if (change.action !== "FINISH") {
        for (const queryKey of [
          myDayKey(actorId),
          myTasksKey(actorId),
          dayPlanKey(actorId),
          teamKey(actorId),
          projectCacheKey(actorId),
          projectBoardKey(actorId),
          overviewAttentionKey(actorId),
          detailKey(actorId, change.taskId),
        ]) {
          void client.invalidateQueries({ queryKey });
        }
      }
      await client.invalidateQueries(review);
    },
  });
}
