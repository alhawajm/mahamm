"use client";

import { Bell, BellOff, CalendarDays } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import * as Tooltip from "radix-ui/tooltip";
import { useEffect, useRef, useState } from "react";
import { Avatar, Skeleton } from "../../components/ui/content";
import { Button } from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import shellStyles from "../../components/shell/shell-navigation.module.css";
import { dailyDigestToggleId } from "../../lib/digest";
import {
  dailyDigestNotificationHref,
  type NotificationFeedItem,
} from "../../lib/notifications";
import { BUSINESS_TZ, calendarDateToStorage } from "../../lib/time";
import { useCaptureControls } from "../capture/provider";
import {
  useMarkNotificationsRead,
  useNotificationFeed,
  useUnreadNotifications,
} from "./data";
import styles from "./notifications.module.css";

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
  const task = item.kind === "dailyDigest" ? null : item;
  const actor = task?.actor;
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
        data-unread={!item.readAt}
      >
        <span
          className={task ? styles.avatar : styles.digestIcon}
          aria-hidden="true"
        >
          {task ? <Avatar name={name} /> : <CalendarDays size={16} />}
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
              : t("dailyDigestReady")}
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

function NotificationFeed({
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
  const [showLoading, setShowLoading] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const paging = useRef(false);
  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setShowLoading(true), 150);
    return () => window.clearTimeout(timer);
  }, [loading]);
  useEffect(() => {
    if (focusId) document.getElementById(`notification-${focusId}`)?.focus();
  }, [focusId]);
  if (!loading && showLoading) setShowLoading(false);

  if (loading)
    return showLoading ? (
      <div className={styles.loading} role="status" aria-label={t("loading")}>
        <div aria-hidden="true">
          {[1, 2, 3].map((row) => (
            <Skeleton key={row} kind="row" label={t("loading")} />
          ))}
        </div>
      </div>
    ) : null;
  if (!feed.data || (feed.isError && !feed.isFetchNextPageError))
    return (
      <div className={styles.notice}>
        <p role="alert">{t("unavailable")}</p>
        <Button variant="secondary" onClick={() => void feed.refetch()}>
          {t("retry")}
        </Button>
      </div>
    );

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

export function Notifications({ actorId }: { actorId: string }) {
  const t = useTranslations("Notifications");
  const format = useFormatter();
  const { online } = useCaptureControls();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const destination = useRef<string | null>(null);
  const unread = useUnreadNotifications(actorId, online);
  const read = useMarkNotificationsRead(actorId);
  const count = online && !unread.isError ? (unread.data?.unreadCount ?? 0) : 0;
  const number = format.number(count, { numberingSystem: "latn" });
  const label = count ? t("bellWithUnread", { count: number }) : t("title");
  return (
    <Tooltip.Root>
      <Sheet
        variant="fullscreen-panel"
        title={t("title")}
        description={t("description")}
        closeLabel={t("close")}
        open={open}
        onOpenChange={(next) => {
          if (next) destination.current = null;
          setOpen(next);
        }}
        onCloseAutoFocus={(event) => {
          const href = destination.current;
          destination.current = null;
          if (!href) return;
          const current = window.location.pathname + window.location.search;
          if (href === current) return;
          // Let the destination focus its content after the dialog releases focus.
          event.preventDefault();
          queueMicrotask(() => {
            const digest = href === dailyDigestNotificationHref;
            if (digest && href === current + window.location.hash) {
              document.getElementById(dailyDigestToggleId)?.focus();
              return;
            }
            router.push(href, { scroll: digest });
          });
        }}
        trigger={
          <Tooltip.Trigger asChild>
            <Button
              variant="ghost"
              aria-label={label}
              className={styles.trigger}
              data-notifications-trigger
            >
              <Bell size={20} strokeWidth={1.75} aria-hidden="true" />
              {count > 0 && (
                <span
                  className={styles.badge}
                  data-notifications-badge
                  aria-hidden="true"
                >
                  {count > 99 ? t("maxCount") : number}
                </span>
              )}
            </Button>
          </Tooltip.Trigger>
        }
      >
        {online ? (
          <NotificationFeed
            actorId={actorId}
            read={read}
            onNavigate={(href) => {
              destination.current = href;
              setOpen(false);
            }}
          />
        ) : (
          <p className={styles.notice} role="status">
            {t("offline")}
          </p>
        )}
      </Sheet>
      <Tooltip.Portal>
        <Tooltip.Content
          className={shellStyles.tooltip}
          side="bottom"
          sideOffset={8}
        >
          {t("title")}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
