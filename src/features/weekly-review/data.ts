"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import type { Role } from "../../generated/prisma/client";
import {
  weeklyReviewActorHeader,
  weeklyReviewSchema,
  type WeeklyReviewData,
} from "../../lib/weekly-review";

export function weeklyReviewKey(actorId: string) {
  return ["weekly-review", actorId] as const;
}

export function useWeeklyReview({
  actorId,
  actorRole,
  presenting,
  initialData,
}: {
  actorId: string;
  actorRole: Role;
  presenting: boolean;
  initialData?: WeeklyReviewData;
}) {
  const pathname = usePathname();
  const active = pathname === (presenting ? "/review/present" : "/review");
  const query = useQuery({
    queryKey: [
      ...weeklyReviewKey(actorId),
      actorRole,
      presenting ? "presentation" : "workspace",
    ],
    initialData: initialData?.actorId === actorId ? initialData : undefined,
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
        headers: { [weeklyReviewActorHeader]: actorId },
        signal,
      });
      // Authorization changes replace the previous projection; network failures do not.
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw new Error("Weekly review read failed.");
      const data = weeklyReviewSchema.parse(await response.json());
      return data.actorId === actorId ? data : null;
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
