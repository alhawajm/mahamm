"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import {
  inboxDtoSchema,
  type InboxAction,
  type InboxCard,
  type InboxDto,
} from "../../lib/inbox";
import { inboxKey } from "../../lib/inbox-key";
import { myDayKey } from "../../lib/my-day-key";
import { taskDtoSchema, type TaskDto } from "../../lib/tasks";
import {
  notificationFeedKey,
  notificationUnreadKey,
} from "../notifications/data";
import { projectBoardKey } from "../project-board/cache";
import { lockProjectCache, projectCacheKey } from "../projects/cache";
import { teamKey } from "../team/cache";

class InboxApiError extends Error {
  constructor(readonly status: number) {
    super("Inbox request failed.");
  }
}

export function useInbox(actorId: string, initialData?: InboxDto) {
  const query = useQuery({
    queryKey: inboxKey(actorId),
    initialData,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/inbox", { signal, cache: "no-store" });
      // Replace previously authorized cache data when access is denied.
      if (response.status === 401 || response.status === 403) return null;
      if (!response.ok) throw new InboxApiError(response.status);
      return inboxDtoSchema.parse(await response.json());
    },
  });
  return {
    ...query,
    data: query.data ?? undefined,
    isError: query.isError || query.data === null,
  };
}

type Command = { id: string; input: InboxAction };

function applyResult(
  data: InboxDto,
  { id, input }: Command,
  saved?: TaskDto,
): InboxDto {
  const apply = (card: InboxCard): InboxCard => {
    if (card.id !== id) return card;
    switch (input.action) {
      case "ACCEPT":
      case "TAKE":
        return {
          ...card,
          dueDate: saved?.dueDate ?? input.dueDate,
          owner: input.action === "TAKE" ? card.requester : card.owner,
          outcome: "ACCEPTED",
          declineReason: null,
          declineNote: null,
          canCancel: false,
          canRecover: false,
          canReply: false,
        };
      case "DECLINE":
        return {
          ...card,
          outcome: "DECLINED",
          declineReason: input.reason,
          declineNote: input.note ?? null,
          canReply: false,
        };
      case "MERGE":
        return {
          ...card,
          outcome: "MERGED",
          canCancel: false,
          canReply: false,
          mergedInto:
            data.mergeTargets.find((task) => task.id === input.targetId)
              ?.title ?? null,
        };
      case "REASSIGN":
        return {
          ...card,
          outcome: "PENDING",
          declineReason: null,
          declineNote: null,
          canRecover: false,
          canReply: false,
          owner:
            data.people.find((person) => person.id === input.ownerId) ??
            card.owner,
        };
      case "DROP":
        return {
          ...card,
          outcome: "CANCELLED",
          dropReason: input.reason.trim(),
          canCancel: false,
          canRecover: false,
          canReply: false,
        };
      default:
        // The service assigns the authoritative comment ID/time.
        return card;
    }
  };
  return {
    ...data,
    received: data.received
      .map(apply)
      .filter((card) => card.outcome === "PENDING"),
    sent: data.sent.map(apply),
  };
}

export function useInboxAction(actorId: string) {
  const client = useQueryClient();
  const router = useRouter();
  const key = inboxKey(actorId);
  return useMutation({
    mutationFn: async ({ id, input }: Command) => {
      if (!navigator.onLine) throw new InboxApiError(503);
      const response = await fetch(
        `/api/tasks/${encodeURIComponent(id)}/request`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      if (!response.ok) throw new InboxApiError(response.status);
      return taskDtoSchema.parse(await response.json());
    },
    onMutate: async (command) => {
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<InboxDto | null>(key);
      if (previous) client.setQueryData(key, applyResult(previous, command));
      return { previous };
    },
    onError: (error, _command, context) => {
      if (error instanceof InboxApiError && [401, 403].includes(error.status))
        client.setQueryData(key, null);
      else if (context?.previous && client.getQueryData(key) !== null)
        client.setQueryData(key, context.previous);
    },
    onSuccess: (saved, command, context) => {
      // Reapply against the original snapshot to match the server's acknowledgement.
      if (context?.previous && client.getQueryData(key) !== null)
        client.setQueryData(key, applyResult(context.previous, command, saved));
      // A capture or project edit may still roll back its earlier snapshot.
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
      void client.invalidateQueries({ queryKey: myDayKey(actorId) });
      void client.invalidateQueries({ queryKey: teamKey(actorId) });
      void client.invalidateQueries({ queryKey: notificationFeedKey(actorId) });
      void client.invalidateQueries({
        queryKey: notificationUnreadKey(actorId),
      });
      router.refresh();
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: key });
    },
  });
}
