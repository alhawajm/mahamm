"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  taskRecurrenceActorHeader,
  taskRecurrenceSchema,
  type TaskRecurrenceDto,
  type TaskRecurrenceInput,
} from "../../lib/task-recurrence";
import { MyDayApiError, taskApiError } from "../my-day/data";
import { detailKey } from "../../lib/task-detail-key";

type PendingRule = Omit<
  NonNullable<TaskRecurrenceDto["rule"]>,
  "nextDueDate"
> & {
  nextDueDate?: string;
};
type RecurrenceView = { canManage: boolean; rule: PendingRule | null };

export function recurrenceAccessDenied(status: number) {
  return [401, 403, 404].includes(status);
}

export function useDetailRecurrence(
  actorId: string,
  taskId: string,
  online: boolean,
) {
  const client = useQueryClient();
  const queryKey = ["task-recurrence", actorId, taskId] as const;
  const exact = { queryKey, exact: true };
  const path = `/api/tasks/${encodeURIComponent(taskId)}/recurrence`;
  const headers = { [taskRecurrenceActorHeader]: actorId };
  const query = useQuery({
    queryKey,
    enabled: online,
    gcTime: 0,
    refetchOnMount: "always",
    queryFn: async ({ signal }): Promise<RecurrenceView | null> => {
      const response = await fetch(path, {
        headers,
        cache: "no-store",
        signal,
      });
      if (recurrenceAccessDenied(response.status)) return null;
      if (!response.ok) throw await taskApiError(response);
      return taskRecurrenceSchema.parse(await response.json());
    },
  });
  const mutation = useMutation({
    gcTime: 0,
    mutationFn: async (input: TaskRecurrenceInput) => {
      const response = await fetch(path, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(input),
      });
      if (!response.ok) throw await taskApiError(response);
      return taskRecurrenceSchema.parse(await response.json());
    },
    onMutate: async (input) => {
      await client.cancelQueries(exact);
      const previous = client.getQueryData<RecurrenceView | null>(queryKey);
      if (!previous?.canManage) return;
      const optimistic = client.setQueryData<RecurrenceView | null>(
        queryKey,
        () => ({
          canManage: true,
          rule:
            input.action === "STOP"
              ? null
              : { weekdays: input.weekdays, everyNWeeks: input.everyNWeeks },
        }),
      );
      return { previous, optimistic };
    },
    onError: async (error, _input, context) => {
      const status = error instanceof MyDayApiError ? error.status : 0;
      if (recurrenceAccessDenied(status)) {
        await client.cancelQueries(exact);
        client.setQueryData(queryKey, null);
      } else if (context) {
        client.setQueryData<RecurrenceView | null>(queryKey, (current) =>
          current === context.optimistic ? context.previous : current,
        );
      }
      if (status === 409) void client.invalidateQueries(exact);
    },
    onSuccess: async (updated) => {
      await client.cancelQueries(exact);
      client.setQueryData<RecurrenceView | null>(queryKey, (current) =>
        current?.canManage ? updated : current,
      );
      void client.invalidateQueries({
        queryKey: detailKey(actorId, taskId),
        exact: true,
      });
    },
  });
  return { query, mutation };
}
