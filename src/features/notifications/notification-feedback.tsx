import { useTranslations } from "next-intl";
import { Skeleton } from "../../components/ui/content";
import { Button } from "../../components/ui/basic-controls";
import styles from "./notifications.module.css";

export function NotificationLoading() {
  const t = useTranslations("Notifications");
  return (
    <div className={styles.loading} role="status" aria-label={t("loading")}>
      <div aria-hidden="true">
        {[1, 2, 3].map((row) => (
          <Skeleton key={row} kind="row" label={t("loading")} />
        ))}
      </div>
    </div>
  );
}

export function NotificationProblem({ retry }: { retry(): void }) {
  const t = useTranslations("Notifications");
  return (
    <div className={styles.notice}>
      <p role="alert">{t("unavailable")}</p>
      <Button variant="secondary" onClick={retry}>
        {t("retry")}
      </Button>
    </div>
  );
}
