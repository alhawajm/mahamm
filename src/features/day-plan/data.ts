"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { dayPlanKey } from "../../lib/day-plan-key";
import {
  dayPlanContextSchema,
  dayPlanResultSchema,
  type DayPlanInput,
} from "../../lib/day-plan";
import type { MyDay } from "../../lib/my-day";
import { myDayKey } from "../../lib/my-day-key";
import { inboxKey } from "../../lib/inbox-key";
import { overviewAttentionKey } from "../../lib/overview-attention-key";
import { MyDayApiError, taskApiError } from "../my-day/data";
import { projectBoardKey } from "../project-board/cache";
import { lockProjectCache, projectCacheKey } from "../projects/cache";
import { teamKey } from "../team/cache";

export type DayPlanDraft = Omit<DayPlanInput, "submissionId">;
export type DayPlanProblem =
  "changed" | "couldNotSave" | "offline" | "noAccess";

export function useDayPlan(actorId: string, open: boolean) {
  return useQuery({
    queryKey: dayPlanKey(actorId),
    enabled: open,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/day-plan", {
        signal,
        cache: "no-store",
      });
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw await taskApiError(response);
      const data = dayPlanContextSchema.parse(await response.json());
      return data.actorId === actorId ? data : null;
    },
  });
}

function projectPlan(day: MyDay, draft: DayPlanDraft): MyDay {
  const decisions = new Map(
    draft.decisions.map((choice) => [choice.taskId, choice]),
  );
  const selected = new Set(draft.selections.map(({ taskId }) => taskId));
  return {
    ...day,
    planPrompt: null,
    tasks: day.tasks.flatMap((task) => {
      const decision = decisions.get(task.id);
      switch (decision?.action) {
        case "TODAY":
          return [{ ...task, plannedDate: draft.date }];
        case "NEW_DATE":
          return [{ ...task, dueDate: decision.dueDate }];
        case "DROP":
          return [];
        case "HAND_OVER": {
          const owner = day.people.find(({ id }) => id === decision.ownerId);
          const requester = task.requesterId === day.actor.id;
          const review =
            task.status === "IN_REVIEW" && task.reviewerId === day.actor.id;
          return owner && (requester || review)
            ? [{ ...task, ownerId: owner.id, owner }]
            : [];
        }
        default:
          return [
            selected.has(task.id) ? { ...task, plannedDate: draft.date } : task,
          ];
      }
    }),
  };
}

async function submitPlan(input: DayPlanInput) {
  const response = await fetch("/api/day-plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await taskApiError(response);
  return dayPlanResultSchema.parse(await response.json());
}

function issue(error: unknown): DayPlanProblem {
  if (!navigator.onLine) return "offline";
  if (error instanceof MyDayApiError) {
    if ([401, 403].includes(error.status)) return "noAccess";
    if (error.status === 409) return "changed";
  }
  return "couldNotSave";
}

export function useDayPlanWrite(actorId: string) {
  const client = useQueryClient();
  const myDay = myDayKey(actorId);
  const planner = dayPlanKey(actorId);
  const last = useRef<{ draft: string; id: string } | null>(null);
  const writing = useRef(false);
  const mutation = useMutation({
    mutationFn: submitPlan,
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: myDay });
      const previous = client.getQueryData<MyDay | null>(myDay);
      const optimistic =
        previous?.today === input.date
          ? client.setQueryData(myDay, projectPlan(previous, input))
          : undefined;
      return { previous, optimistic };
    },
    onError: (error, _input, context) => {
      if (error instanceof MyDayApiError && [401, 403].includes(error.status)) {
        client.setQueryData(myDay, null);
        client.setQueryData(planner, null);
      } else if (context?.optimistic && context.previous) {
        const { previous, optimistic } = context;
        client.setQueryData<MyDay | null>(myDay, (current) =>
          current === optimistic ? previous : current,
        );
      }
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: inboxKey(actorId) });
      void client.invalidateQueries({ queryKey: ["capture-context", actorId] });
      void client.invalidateQueries({ queryKey: teamKey(actorId) });
      void client.invalidateQueries({
        queryKey: overviewAttentionKey(actorId),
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
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: myDay });
      void client.invalidateQueries({ queryKey: planner });
    },
  });

  async function save(
    draft: DayPlanDraft,
  ): Promise<DayPlanProblem | undefined> {
    if (!navigator.onLine) return "offline";
    if (writing.current) return "changed";
    writing.current = true;
    const byTask = (a: { taskId: string }, b: { taskId: string }) =>
      a.taskId.localeCompare(b.taskId);
    const input = {
      ...draft,
      decisions: [...draft.decisions].sort(byTask),
      selections: [...draft.selections].sort(byTask),
    };
    const fingerprint = JSON.stringify(input);
    if (last.current?.draft !== fingerprint)
      last.current = { draft: fingerprint, id: crypto.randomUUID() };
    try {
      await mutation.mutateAsync({ ...input, submissionId: last.current.id });
      last.current = null;
    } catch (error) {
      return issue(error);
    } finally {
      writing.current = false;
    }
  }

  return { save, pending: mutation.isPending };
}
