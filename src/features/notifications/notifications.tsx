"use client";

import { Bell } from "lucide-react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import * as Tooltip from "radix-ui/tooltip";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/controls";
import { Sheet } from "../../components/ui/overlays";
import shellStyles from "../../components/shell/shell-navigation.module.css";
import { dailyDigestToggleId } from "../../lib/digest";
import { dailyDigestNotificationHref } from "../../lib/notification-summary";
import { weeklySummaryPath } from "../../lib/weekly-summary";
import { useCaptureControls } from "../capture/provider";
import { useMarkNotificationsRead, useUnreadNotifications } from "./data";
import {
  NotificationLoading,
  NotificationProblem,
} from "./notification-feedback";
import styles from "./notifications.module.css";

type FeedComponent = typeof import("./notification-feed").NotificationFeed;

export function Notifications({ actorId }: { actorId: string }) {
  const t = useTranslations("Notifications");
  const format = useFormatter();
  const { online } = useCaptureControls();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [Feed, setFeed] = useState<FeedComponent | "failed" | null>(null);
  const destination = useRef<string | null>(null);
  const unread = useUnreadNotifications(actorId, online);
  const read = useMarkNotificationsRead(actorId);
  useEffect(() => {
    if (!open || !online || Feed) return;
    let active = true;
    void import("./notification-feed").then(
      ({ NotificationFeed }) => {
        if (active) setFeed(() => NotificationFeed);
      },
      () => {
        if (active) setFeed("failed");
      },
    );
    return () => {
      active = false;
    };
  }, [open, online, Feed]);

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
          const weeklySummary = href.startsWith(`${weeklySummaryPath}?week=`);
          if (href === current && !weeklySummary) return;
          // Let the destination focus its content after the dialog releases focus.
          event.preventDefault();
          queueMicrotask(() => {
            const digest = href === dailyDigestNotificationHref;
            if (digest && href === current + window.location.hash) {
              document.getElementById(dailyDigestToggleId)?.focus();
              return;
            }
            if (href === current) {
              document.getElementById("weekly-summary-title")?.focus();
              return;
            }
            router.push(href, { scroll: digest || weeklySummary });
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
        {!online ? (
          <p className={styles.notice} role="status">
            {t("offline")}
          </p>
        ) : Feed === "failed" ? (
          <NotificationProblem retry={() => setFeed(null)} />
        ) : Feed ? (
          <Feed
            actorId={actorId}
            read={read}
            onNavigate={(href) => {
              destination.current = href;
              setOpen(false);
            }}
          />
        ) : (
          <NotificationLoading />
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
