"use client";

import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, CalendarDays, CircleAlert } from "lucide-react";
import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "../../components/ui/content";
import { Button } from "../../components/ui/basic-controls";
import {
  notificationFeedSchema,
  type NotificationFeed,
  type NotificationFeedItem,
} from "../../lib/notifications";
import { BUSINESS_TZ, calendarDateToStorage } from "../../lib/time";
import {
  notificationFeedKey,
  notificationUnreadKey,
  readNotification,
  type NotificationFeedPages,
  type useMarkNotificationsRead,
} from "./data";
import {
  NotificationLoading,
  NotificationProblem,
} from "./notification-feedback";
import styles from "./notifications.module.css";

function useNotificationFeed(actorId: string) {
  const client = useQueryClient();
  return useInfiniteQuery<
    NotificationFeed,
    Error,
    NotificationFeedPages,
    ReturnType<typeof notificationFeedKey>,
    string | null
  >({
    queryKey: notificationFeedKey(actorId),
    initialPageParam: null,
    getNextPageParam: ({ nextCursor }) => nextCursor,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    queryFn: async ({ pageParam, signal }) => {
      const path = pageParam
        ? `/api/notifications?cursor=${encodeURIComponent(pageParam)}`
        : "/api/notifications";
      const page = notificationFeedSchema.parse(
        await readNotification(path, actorId, signal),
      );
      if (!signal.aborted && pageParam === null)
        client.setQueryData(notificationUnreadKey(actorId), {
          unreadCount: page.unreadCount,
        });
      return page;
    },
  });
}

function NotificationItem({
  item,
  onOpen,
}: {
  item: NotificationFeedItem;
  onOpen: (item: NotificationFeedItem) => void;
}) {
  const t = useTranslations("Notifications");
  const reasons = useTranslations("Inbox.reasons");
  const people = useTranslations("Projects");
  const format = useFormatter();
  const locale = useLocale();
  const summary = item.kind === "jobFailureSummary" ? item : null;
  const task = "taskTitle" in item ? item : null;
  const actor = task?.actor;
  const personAvatar = task && actor !== null;
  const name =
    actor === "FORMER_MEMBER"
      ? people("formerMember")
      : (locale === "ar" && actor?.nameAr?.trim()) ||
        actor?.nameEn ||
        t("teamMember");
  const date = new Date(item.createdAt);
  const declineReason =
    task?.declineReason === "OTHER" ? null : task?.declineReason;
  return (
    <li>
      <Link
        id={`notification-${item.id}`}
        href={item.href}
        prefetch={false}
        onNavigate={(event) => {
          event.preventDefault();
          onOpen(item);
        }}
        className={styles.item}
        data-notification-kind={item.kind}
        data-unread={!item.readAt}
      >
        <span
          className={personAvatar ? styles.avatar : styles.digestIcon}
          aria-hidden="true"
        >
          {personAvatar ? (
            <Avatar name={name} />
          ) : summary ? (
            <CircleAlert size={16} />
          ) : task || item.kind === "eventRequestBatch" ? (
            <Bell size={16} />
          ) : (
            <CalendarDays size={16} />
          )}
        </span>
        <div>
          <p className={styles.sentence}>
            {task
              ? t.rich(`activity.${task.kind}`, {
                  person: () => <bdi dir="auto">{name}</bdi>,
                  task: () => (
                    <strong>
                      <bdi dir="auto">{task.taskTitle}</bdi>
                    </strong>
                  ),
                })
              : summary
                ? t("jobFailureSummary", {
                    date: format.dateTime(calendarDateToStorage(summary.date), {
                      dateStyle: "medium",
                      timeZone: "UTC",
                      numberingSystem: "latn",
                    }),
                    runs: String(summary.failedRuns),
                    jobs: String(summary.affectedJobs),
                  })
                : item.kind === "eventRequestBatch"
                  ? t("eventRequestBatch")
                  : t(
                      item.kind === "weeklySummary"
                        ? "weeklySummaryReady"
                        : "dailyDigestReady",
                    )}
          </p>
          <div className={styles.meta}>
            <time dateTime={item.createdAt} dir="auto">
              {format.dateTime(date, {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: BUSINESS_TZ,
                numberingSystem: "latn",
              })}
            </time>
            {task?.dueDate && (
              <span>
                {t("due", {
                  date: format.dateTime(calendarDateToStorage(task.dueDate), {
                    dateStyle: "medium",
                    timeZone: "UTC",
                    numberingSystem: "latn",
                  }),
                })}
              </span>
            )}
            {declineReason && <span>{reasons(declineReason)}</span>}
          </div>
        </div>
        {!item.readAt && (
          <span className={styles.unreadDot}>
            <span className="sr-only">{t("unread")}</span>
          </span>
        )}
      </Link>
    </li>
  );
}

export function NotificationFeed({
  actorId,
  read,
  onNavigate,
}: {
  actorId: string;
  read: ReturnType<typeof useMarkNotificationsRead>;
  onNavigate: (href: string) => void;
}) {
  const t = useTranslations("Notifications");
  const format = useFormatter();
  const feed = useNotificationFeed(actorId);
  const loading =
    !feed.isError && (!feed.isFetchedAfterMount || feed.isPending);
  const [focusId, setFocusId] = useState<string | null>(null);
  const paging = useRef(false);
  useEffect(() => {
    if (focusId) document.getElementById(`notification-${focusId}`)?.focus();
  }, [focusId]);
  if (loading) return <NotificationLoading />;
  if (!feed.data || (feed.isError && !feed.isFetchNextPageError))
    return <NotificationProblem retry={() => void feed.refetch()} />;

  const pages = feed.data.pages;
  const today = pages.flatMap((page) => page.groups.today);
  const earlier = pages.flatMap((page) => page.groups.earlier);
  const unreadCount = pages[0].unreadCount;
  function open(item: NotificationFeedItem) {
    if (!item.readAt) read.mark({ id: item.id });
    onNavigate(item.href);
  }
  async function loadEarlier(trigger: HTMLButtonElement, pageCount: number) {
    if (paging.current) return;
    paging.current = true;
    try {
      const result = await feed.fetchNextPage();
      const page = result.data?.pages[pageCount];
      if (!page || result.isFetchNextPageError) return;
      const first = page.groups.today[0] ?? page.groups.earlier[0];
      if (
        document.activeElement === trigger ||
        document.activeElement === document.body
      ) {
        setFocusId(first?.id ?? earlier.at(-1)?.id ?? today.at(-1)?.id ?? null);
      }
    } finally {
      paging.current = false;
    }
  }
  if (!today.length && !earlier.length)
    return (
      <div className={styles.empty}>
        <span>
          <BellOff size={24} strokeWidth={1.55} aria-hidden="true" />
        </span>
        <p className={styles.emptyTitle}>{t("emptyTitle")}</p>
        <p>{t("emptyDescription")}</p>
      </div>
    );

  return (
    <div className={styles.feed}>
      <div className={styles.toolbar}>
        <span role="status" className={styles.feedStatus}>
          {unreadCount
            ? t("unreadSummary", {
                count: format.number(unreadCount, { numberingSystem: "latn" }),
              })
            : t("caughtUp")}
        </span>
        <Button
          variant="ghost"
          aria-disabled={!unreadCount || read.isPending}
          onClick={() => {
            if (unreadCount && !read.isPending) read.mark({ all: true });
          }}
        >
          {t("markAllRead")}
        </Button>
      </div>
      {(
        [
          ["today", today],
          ["earlier", earlier],
        ] as const
      ).map(
        ([key, items]) =>
          items.length > 0 && (
            <section
              key={key}
              aria-labelledby={`notifications-${key}`}
              className={styles.group}
            >
              <h3 id={`notifications-${key}`}>{t(key)}</h3>
              <ul>
                {items.map((item) => (
                  <NotificationItem key={item.id} item={item} onOpen={open} />
                ))}
              </ul>
            </section>
          ),
      )}
      {feed.hasNextPage && (
        <div className={styles.more} aria-busy={feed.isFetchingNextPage}>
          {feed.isFetchNextPageError && (
            <p role="alert">{t("moreUnavailable")}</p>
          )}
          <Button
            variant="secondary"
            aria-disabled={feed.isFetchingNextPage}
            onClick={(event) =>
              void loadEarlier(event.currentTarget, pages.length)
            }
          >
            {t(feed.isFetchNextPageError ? "retry" : "loadEarlier")}
          </Button>
        </div>
      )}
    </div>
  );
}
