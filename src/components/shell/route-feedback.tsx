import Link from "next/link";
import { useTranslations } from "next-intl";
import { CircleAlert, FileQuestion, LockKeyhole } from "lucide-react";
import { DirectionalIcon } from "../directional-icon";
import { Button } from "../ui/basic-controls";
import styles from "./route-placeholder.module.css";

export function BackLink() {
  const t = useTranslations("Pages");
  return (
    <Link href="/" className={styles.back}>
      <DirectionalIcon name="arrow-left" size={18} aria-hidden="true" />
      {t("back")}
    </Link>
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
