"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  CalendarDays,
  ChartNoAxesCombined,
  FolderOpen,
  Inbox,
  Settings,
  ShieldCheck,
  Sun,
  Users,
} from "lucide-react";
import { Skeleton } from "../ui/content";
import { BackLink } from "./route-feedback";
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
