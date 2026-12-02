"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Skeleton } from "../../components/ui/content";
import styles from "./my-day-screen.module.css";

export function MyDayLoadingRows({
  showHomeTitle = false,
}: {
  showHomeTitle?: boolean;
}) {
  const t = useTranslations("MyDay");
  const home = useTranslations("Home");
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const delay = setTimeout(() => setVisible(true), 150);
    return () => clearTimeout(delay);
  }, []);
  if (!visible) return null;
  const label = t("loading");
  return (
    <>
      {showHomeTitle && (
        <header className={styles.header}>
          <h1 className={styles.pageTitle}>{home("title")}</h1>
        </header>
      )}
      <div className={styles.loading}>
        <Skeleton kind="row" label={label} />
        <div aria-hidden="true">
          <Skeleton kind="row" label={label} />
        </div>
        <div aria-hidden="true">
          <Skeleton kind="row" label={label} />
        </div>
      </div>
    </>
  );
}
