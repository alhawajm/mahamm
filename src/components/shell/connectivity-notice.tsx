"use client";

import { useTranslations } from "next-intl";
import { useCaptureControls } from "../../features/capture/provider";
import { Button } from "../ui/basic-controls";
import styles from "./app-shell.module.css";

export function ConnectivityNotice({
  presenting = false,
}: {
  presenting?: boolean;
}) {
  const t = useTranslations("Shell");
  const capture = useTranslations("Capture");
  const review = useTranslations("WeeklyReview");
  const { online, queuedCount, syncOffline, hasOfflineReview, open } =
    useCaptureControls();
  if (presenting) {
    return online ? null : (
      <div className={styles.offline} role="status">
        {review("offline")}
      </div>
    );
  }
  if (online && queuedCount === 0 && !hasOfflineReview) return null;
  return (
    <div className={styles.offline} data-online={online}>
      {!online && <span role="status">{t("offline")}</span>}
      {queuedCount > 0 && (
        <span role="status">
          {capture("offlineQueued", {
            count: queuedCount,
            number: String(queuedCount),
          })}
        </span>
      )}
      {online && queuedCount > 0 && (
        <Button variant="ghost" onClick={syncOffline}>
          {capture("offlineSyncNow")}
        </Button>
      )}
      {online && hasOfflineReview && (
        <Button variant="ghost" onClick={open}>
          {capture("offlineReviewAction")}
        </Button>
      )}
    </div>
  );
}
