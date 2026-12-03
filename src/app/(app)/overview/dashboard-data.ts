"use client";

import { useQuery } from "@tanstack/react-query";
import { taskApiError } from "../../../features/my-day/data";
import { overviewAttentionActorHeader } from "../../../lib/overview-attention";
import { overviewAttentionKey } from "../../../lib/overview-attention-key";
import {
  overviewDashboardSchema,
  overviewTileDataSchema,
  type OverviewTile,
} from "../../../lib/overview-dashboard";

function readOverviewRequest(
  actorId: string,
  signal: AbortSignal,
  tile?: OverviewTile,
) {
  const query = tile ? `?tile=${encodeURIComponent(tile)}` : "";
  return fetch(`/api/overview/dashboard${query}`, {
    cache: "no-store",
    headers: { [overviewAttentionActorHeader]: actorId },
    signal,
  });
}

export function useOverviewDashboard(actorId: string, online: boolean) {
  return useQuery({
    queryKey: [...overviewAttentionKey(actorId), "dashboard"],
    enabled: online,
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const response = await readOverviewRequest(actorId, signal);
      if ([401, 403].includes(response.status)) return null;
      if (!response.ok) throw await taskApiError(response);
      const snapshot = overviewDashboardSchema.parse(await response.json());
      return snapshot.actorId === actorId ? snapshot : null;
    },
  });
}

export function useOverviewTile(
  actorId: string,
  tile: OverviewTile,
  online: boolean,
) {
  return useQuery({
    queryKey: [...overviewAttentionKey(actorId), "dashboard", tile],
    enabled: online,
    gcTime: 0,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await readOverviewRequest(actorId, signal, tile);
      if ([401, 403].includes(response.status)) return null;
      if (!response.ok) throw await taskApiError(response);
      const result = overviewTileDataSchema.parse(await response.json());
      return result.actorId === actorId && result.tile === tile ? result : null;
    },
  });
}
