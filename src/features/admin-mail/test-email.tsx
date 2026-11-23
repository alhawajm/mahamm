"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "../../components/ui/controls";
import { testEmailResult } from "../../lib/test-email";
import { useCapture } from "../capture/provider";
import styles from "./test-email.module.css";

type Status =
  "idle" | "sending" | "accepted" | "retryable" | "rejected" | "unknown";

export function TestEmail({
  actorId,
  available,
}: {
  actorId: string;
  available: boolean;
}) {
  const t = useTranslations("AdminMail");
  const { online } = useCapture();
  const [status, setStatus] = useState<Status>("idle");
  const sending = useRef(false);
  const disabled = !available || !online || status === "sending";
  async function send() {
    if (disabled || sending.current) return;
    sending.current = true;
    setStatus("sending");
    try {
      const response = await fetch("/api/admin/test-email", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actorId }),
      });
      const result = testEmailResult.safeParse(await response.json());
      setStatus(result.success ? result.data.status : "rejected");
    } catch {
      setStatus("unknown");
    } finally {
      sending.current = false;
    }
  }
  const feedback = !available
    ? t("unavailable")
    : !online
      ? t("offline")
      : status !== "idle"
        ? t(status)
        : "";
  return (
    <div className={styles.action}>
      <Button
        variant="primary"
        aria-disabled={disabled}
        onClick={() => void send()}
      >
        {t("send")}
      </Button>
      <p className={styles.feedback} role="status">
        {feedback}
      </p>
    </div>
  );
}
