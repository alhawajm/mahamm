"use client";

import { useQuery } from "@tanstack/react-query";
import { taskApiError } from "../../../features/my-day/data";
import {
  overviewAttentionActorHeader,
  overviewAttentionSchema,
} from "../../../lib/overview-attention";

export const overviewAttentionKey = (actorId: string) =>
  ["overview-attention", actorId] as const;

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
