"use client";

import { useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import styles from "./app-shell.module.css";

function subscribe(changed: () => void) {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}
const browserOnline = () => navigator.onLine;
const serverOnline = () => true;

export function ConnectivityNotice() {
  const t = useTranslations("Shell");
  const online = useSyncExternalStore(subscribe, browserOnline, serverOnline);
  return online ? null : (
    <p role="status" className={styles.offline}>
      {t("offline")}
    </p>
  );
}
