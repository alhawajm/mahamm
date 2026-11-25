"use client";

import { useQuery } from "@tanstack/react-query";
import { myTasksKey } from "../../lib/my-day-key";
import { myTasksActorHeader, myTasksSchema } from "../../lib/my-tasks";
import { useCaptureControls } from "../capture/provider";
import { taskApiError } from "../my-day/data";
import { MyTasksScreen } from "./my-tasks-screen";

export function MyTasksView({ actorId }: { actorId: string }) {
  const { online } = useCaptureControls();
  const query = useQuery({
    queryKey: myTasksKey(actorId),
    enabled: online,
    gcTime: 0,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/my-tasks", {
        cache: "no-store",
        headers: { [myTasksActorHeader]: actorId },
        signal,
      });
      if (!response.ok) throw await taskApiError(response);
      const data = myTasksSchema.parse(await response.json());
      if (data.actorId !== actorId) throw new Error("Unexpected task owner.");
      return data;
    },
  });
  const data =
    online && !query.isError && query.isFetchedAfterMount
      ? query.data
      : undefined;

  return (
    <MyTasksScreen
      data={data}
      isLoading={online && !query.isError && !data}
      isError={query.isError}
      isOffline={!online}
      onRetry={() => void query.refetch()}
    />
  );
}
