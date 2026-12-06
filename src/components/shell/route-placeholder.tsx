"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  CalendarDays,
  ChartNoAxesCombined,
  CircleAlert,
  FileQuestion,
  FolderOpen,
  Inbox,
  LockKeyhole,
  Settings,
  ShieldCheck,
  Sun,
  Users,
} from "lucide-react";
import { DirectionalIcon } from "../directional-icon";
import { Skeleton } from "../ui/content";
import { Button } from "../ui/basic-controls";
import styles from "./route-placeholder.module.css";

const pageIcons = {
  myDay: Sun,
  inbox: Inbox,
  team: Users,
  projects: FolderOpen,
  review: CalendarDays,
  overview: ChartNoAxesCombined,
  settings: Settings,
  stats: ChartNoAxesCombined,
  admin: ShieldCheck,
};
export type RoutePage = keyof typeof pageIcons;

function BackLink() {
  const t = useTranslations("Pages");
  return (
    <Link href="/" className={styles.back}>
      <DirectionalIcon name="arrow-left" size={18} aria-hidden="true" />
      {t("back")}
    </Link>
  );
}

/** A route foundation, with no synthetic task data or unavailable mutations. */
export function RoutePlaceholder({
  page,
  title,
  action,
}: {
  page: RoutePage;
  title?: string;
  action?: ReactNode;
}) {
  const t = useTranslations("Pages");
  const Icon = pageIcons[page];
  const isMyDay = page === "myDay";
  return (
    <section className={styles.page}>
      <h1 className={styles.title}>
        {title ? <bdi dir="auto">{title}</bdi> : t(`${page}.title`)}
      </h1>
      <div className={styles.empty}>
        <Icon
          className={styles.icon}
          size={40}
          strokeWidth={1.25}
          aria-hidden="true"
        />
        <h2>{t(`${page}.heading`)}</h2>
        <p>{t(`${page}.description`)}</p>
        {action}
        {isMyDay && (
          <Link href="/inbox" className={styles.primary}>
            {t("openInbox")}
          </Link>
        )}
        {!isMyDay && <BackLink />}
      </div>
    </section>
  );
}

export function RouteFeedback({
  kind,
  retry,
}: {
  kind: "forbidden" | "error" | "notFound";
  retry?: () => void;
}) {
  const t = useTranslations("Pages");
  const Icon =
    kind === "forbidden"
      ? LockKeyhole
      : kind === "notFound"
        ? FileQuestion
        : CircleAlert;
  return (
    <section
      className={styles.feedback}
      role={kind === "error" ? "alert" : undefined}
    >
      <Icon
        className={styles.icon}
        size={40}
        strokeWidth={1.25}
        aria-hidden="true"
      />
      <h1 className={styles.title}>{t(`${kind}Title`)}</h1>
      <p>{t(`${kind}Description`)}</p>
      {retry && (
        <Button variant="primary" onClick={retry}>
          {t("retry")}
        </Button>
      )}
      <BackLink />
    </section>
  );
}

export function RouteSkeleton() {
  const t = useTranslations("Ui.content");
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 150);
    return () => clearTimeout(timer);
  }, []);
  if (!visible) return null;
  return (
    <div className={styles.loading}>
      <Skeleton kind="tile" label={t("skeleton")} />
    </div>
  );
}
