"use client";

import { useTranslations } from "next-intl";
import { useCaptureControls } from "../../features/capture/provider";
import styles from "./app-shell.module.css";

export function ConnectivityNotice() {
  const t = useTranslations("Shell");
  const { online } = useCaptureControls();
  return online ? null : (
    <p role="status" className={styles.offline}>
      {t("offline")}
    </p>
  );
}
