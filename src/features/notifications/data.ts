"use client";

import {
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
  eventRequestBatchHeader,
  notificationActorHeader,
  notificationUnreadSchema,
} from "../../lib/notification-summary";
import type {
  MarkNotificationsRead,
  NotificationFeed,
  NotificationFeedItem,
} from "../../lib/notifications";
import { reminderDetailsHeader } from "../../lib/reminders";
import { weeklySummaryHeader } from "../../lib/workspace-links";

export const notificationFeedKey = (actorId: string) =>
  ["notifications", actorId, "feed"] as const;
export const notificationUnreadKey = (actorId: string) =>
  ["notifications", actorId, "unread"] as const;
export type NotificationFeedPages = InfiniteData<
  NotificationFeed,
  string | null
>;

export async function readNotification(
  path: string,
  actorId: string,
  signal: AbortSignal,
) {
  const response = await fetch(path, {
    signal,
    cache: "no-store",
    headers: {
      [notificationActorHeader]: actorId,
      [reminderDetailsHeader]: "2",
      [weeklySummaryHeader]: "1",
      [eventRequestBatchHeader]: "1",
    },
  });
  if (!response.ok) throw new Error("Notification read failed.");
  return response.json() as Promise<unknown>;
}

export function useUnreadNotifications(actorId: string, online: boolean) {
  return useQuery({
    queryKey: notificationUnreadKey(actorId),
    enabled: online,
    refetchInterval: 60_000,
    queryFn: async ({ signal }) =>
      notificationUnreadSchema.parse(
        await readNotification("/api/notifications/unread", actorId, signal),
      ),
  });
}

export function useMarkNotificationsRead(actorId: string) {
  const client = useQueryClient();
  const toast = useToast();
  const t = useTranslations("Notifications");
  const feed = notificationFeedKey(actorId);
  const unread = notificationUnreadKey(actorId);
  const queue = useRef(Promise.resolve());
  const pending = useRef(new Set<string | null>());
  const mutation = useMutation({
    mutationFn: async (input: MarkNotificationsRead) => {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          [notificationActorHeader]: actorId,
          [reminderDetailsHeader]: "2",
          [weeklySummaryHeader]: "1",
          [eventRequestBatchHeader]: "1",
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
      const previousFeed = client.getQueryData<NotificationFeedPages>(feed);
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
      client.setQueryData<NotificationFeedPages>(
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
