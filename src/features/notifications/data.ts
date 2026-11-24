"use client";

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { useToast } from "../../components/ui/overlays";
import { systemClock } from "../../lib/clock";
import {
  notificationFeedSchema,
  notificationActorHeader,
  notificationUnreadSchema,
  type MarkNotificationsRead,
  type NotificationFeed,
  type NotificationFeedItem,
} from "../../lib/notifications";

const feedKey = (actorId: string) =>
  ["notifications", actorId, "feed"] as const;
const unreadKey = (actorId: string) =>
  ["notifications", actorId, "unread"] as const;
type FeedPages = InfiniteData<NotificationFeed, string | null>;

async function read(path: string, actorId: string, signal: AbortSignal) {
  const response = await fetch(path, {
    signal,
    cache: "no-store",
    headers: { [notificationActorHeader]: actorId },
  });
  if (!response.ok) throw new Error("Notification read failed.");
  return response.json() as Promise<unknown>;
}

export function useUnreadNotifications(actorId: string, online: boolean) {
  return useQuery({
    queryKey: unreadKey(actorId),
    enabled: online,
    refetchInterval: 60_000,
    queryFn: async ({ signal }) =>
      notificationUnreadSchema.parse(
        await read("/api/notifications/unread", actorId, signal),
      ),
  });
}

export function useNotificationFeed(actorId: string) {
  const client = useQueryClient();
  return useInfiniteQuery<
    NotificationFeed,
    Error,
    FeedPages,
    ReturnType<typeof feedKey>,
    string | null
  >({
    queryKey: feedKey(actorId),
    initialPageParam: null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    queryFn: async ({ pageParam, signal }) => {
      const path = pageParam
        ? `/api/notifications?cursor=${encodeURIComponent(pageParam)}`
        : "/api/notifications";
      const page = notificationFeedSchema.parse(
        await read(path, actorId, signal),
      );
      if (!signal.aborted && pageParam === null)
        client.setQueryData(unreadKey(actorId), {
          unreadCount: page.unreadCount,
        });
      return page;
    },
  });
}

export function useMarkNotificationsRead(actorId: string) {
  const client = useQueryClient();
  const toast = useToast();
  const t = useTranslations("Notifications");
  const feed = feedKey(actorId);
  const unread = unreadKey(actorId);
  const queue = useRef(Promise.resolve());
  const pending = useRef(new Set<string | null>());
  const mutation = useMutation({
    mutationFn: async (input: MarkNotificationsRead) => {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          [notificationActorHeader]: actorId,
        },
        body: JSON.stringify(input),
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Notification update failed.");
      return notificationUnreadSchema.parse(await response.json());
    },
    onMutate: async (input) => {
      await Promise.all([
        client.cancelQueries({ queryKey: feed }),
        client.cancelQueries({ queryKey: unread }),
      ]);
      const previousFeed = client.getQueryData<FeedPages>(feed);
      const previousUnread = client.getQueryData<{ unreadCount: number }>(
        unread,
      );
      const readAt = systemClock.now().toISOString();
      const currentCount = previousUnread?.unreadCount ?? 0;
      const unreadCount =
        "all" in input
          ? 0
          : Math.max(
              0,
              currentCount -
                Number(
                  previousFeed?.pages.some(({ groups }) =>
                    [...groups.today, ...groups.earlier].some(
                      (item) => item.id === input.id && !item.readAt,
                    ),
                  ) ?? false,
                ),
            );
      const mark = (item: NotificationFeedItem) =>
        !item.readAt && ("all" in input || item.id === input.id)
          ? { ...item, readAt }
          : item;
      client.setQueryData(unread, { unreadCount });
      client.setQueryData<FeedPages>(
        feed,
        (current) =>
          current && {
            ...current,
            pages: current.pages.map((page) => ({
              ...page,
              unreadCount,
              groups: {
                today: page.groups.today.map(mark),
                earlier: page.groups.earlier.map(mark),
              },
            })),
          },
      );
      return { previousFeed, previousUnread };
    },
    onSuccess: (result) => client.setQueryData(unread, result),
    onError: (_error, input, previous) => {
      client.setQueryData(feed, previous?.previousFeed);
      client.setQueryData(unread, previous?.previousUnread);
      toast({
        tone: "error",
        message: t("markFailed"),
        action: {
          label: t("retry"),
          onClick: () => {
            void queue.current.then(() => mark(input));
          },
        },
      });
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: feed }),
        client.invalidateQueries({ queryKey: unread }),
      ]),
  });
  function mark(input: MarkNotificationsRead) {
    const key = "id" in input ? input.id : null;
    if (pending.current.has(key)) return;
    pending.current.add(key);
    queue.current = queue.current.then(async () => {
      try {
        await mutation.mutateAsync(input);
      } catch {
        // The failed mutation restores local state and shows its retry action.
      } finally {
        pending.current.delete(key);
      }
    });
  }
  return { mark, isPending: mutation.isPending };
}
