"use client";

import { useTranslations } from "next-intl";
import { Button } from "../../components/ui/basic-controls";
import { Skeleton } from "../../components/ui/content";
import styles from "./daily-digest.module.css";

export function DigestLoading() {
  const t = useTranslations("DailyDigest");
  return <Skeleton kind="row" label={t("loading")} />;
}

export function DigestProblem({ retry }: { retry(): void }) {
  const t = useTranslations("DailyDigest");
  return (
    <div className={styles.problem}>
      <p role="alert">{t("unavailable")}</p>
      <Button onClick={retry}>{t("retry")}</Button>
    </div>
  );
}
