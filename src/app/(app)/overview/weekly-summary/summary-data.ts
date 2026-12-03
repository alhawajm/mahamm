"use client";

import { useQuery } from "@tanstack/react-query";
import { taskApiError } from "../../../../features/my-day/data";
import {
  weeklySummaryActorHeader,
  weeklySummarySchema,
} from "../../../../lib/weekly-summary";

export function useWeeklySummary(
  actorId: string,
  weekStart: string | null,
  online: boolean,
) {
  return useQuery({
    queryKey: ["weekly-summary", actorId, weekStart],
    enabled: online,
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const search = weekStart ? `?week=${encodeURIComponent(weekStart)}` : "";
      const response = await fetch(`/api/overview/weekly-summary${search}`, {
        cache: "no-store",
        headers: { [weeklySummaryActorHeader]: actorId },
        signal,
      });
      if ([401, 403].includes(response.status)) return null;
      if (!response.ok) throw await taskApiError(response);
      const snapshot = weeklySummarySchema.parse(await response.json());
      return snapshot.actorId === actorId ? snapshot : null;
    },
  });
}
