"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { PreferencesControls } from "../../components/preferences-controls";
import { usePreferences } from "../../components/preferences-provider";
import { Button } from "../../components/ui/controls";
import { TaskRow } from "../../components/ui/content";
import styles from "../../components/entry/entry.module.css";
import { DeviceNotifications } from "../push/device-notifications";
import { promptInstall, useInstallOffer } from "../pwa/install-offer";

const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;
type Failure =
  "invalidInput" | "unauthenticated" | "forbidden" | "conflict" | "unavailable";

export function Welcome({
  destination,
  actorId,
}: {
  destination: string;
  actorId: string;
}) {
  const t = useTranslations("Onboarding");
  const statuses = useTranslations("Ui.status");
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  const canInstall = useInstallOffer();
  const continueButton = useRef<HTMLButtonElement>(null);
  const { saving, error: preferenceError } = usePreferences();
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const busy = !ready || saving || finishing;
  const blocked = busy || preferenceError !== null;
  async function finish() {
    if (blocked) return;
    setFinishing(true);
    setError(null);
    try {
      const response = await fetch("/api/me/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) {
        setError(
          response.status === 401
            ? "unauthenticated"
            : response.status === 403
              ? "forbidden"
              : response.status === 409
                ? "conflict"
                : response.status === 400
                  ? "invalidInput"
                  : "unavailable",
        );
        setFinishing(false);
        return;
      }
      const payload: unknown = await response.json();
      if (
        !payload ||
        typeof payload !== "object" ||
        !("onboardedAt" in payload) ||
        typeof payload.onboardedAt !== "string" ||
        !Number.isFinite(Date.parse(payload.onboardedAt)) ||
        new Date(payload.onboardedAt).toISOString() !== payload.onboardedAt
      )
        throw new Error("Invalid onboarding response.");
      if (destination === "/") {
        try {
          sessionStorage.setItem("mahamm:entry-focus", "1");
        } catch {
          /* Focus intent is optional when storage is unavailable. */
        }
      }
      router.replace(destination);
      router.refresh();
    } catch {
      setError("unavailable");
      setFinishing(false);
    }
  }
  const statusLabels = {
    TODO: statuses("TODO"),
    IN_PROGRESS: statuses("IN_PROGRESS"),
    IN_REVIEW: statuses("IN_REVIEW"),
    DONE: statuses("DONE"),
    DROPPED: statuses("DROPPED"),
  };
  return (
    <div id="welcome-step" data-step={step} aria-busy={busy}>
      <div className={styles.welcomeHeader}>
        <div
          className={styles.progress}
          role="progressbar"
          aria-label={t("title")}
          aria-valuemin={0}
          aria-valuemax={3}
          aria-valuenow={step}
          aria-valuetext={t("progress", { step, total: 3 })}
        >
          {[1, 2, 3].map((value) => (
            <span
              key={value}
              className={styles.dot}
              data-current={value === step || undefined}
              aria-hidden="true"
            />
          ))}
        </div>
        <Button
          variant="ghost"
          id="welcome-skip"
          disabled={blocked}
          onClick={() => void finish()}
        >
          {t("skip")}
        </Button>
      </div>
      <section className={styles.step} aria-labelledby="welcome-heading">
        <h2 id="welcome-heading" tabIndex={-1}>
          {t(
            step === 1
              ? "languageTitle"
              : step === 2
                ? "themeTitle"
                : "firstTaskTitle",
          )}
        </h2>
        {step === 1 && (
          <>
            <p>{t("languageDescription")}</p>
            <PreferencesControls fields={["locale"]} />
          </>
        )}
        {step === 2 && (
          <>
            <p>{t("themeDescription")}</p>
            <PreferencesControls fields={["theme"]} />
            <div id="welcome-theme-preview" className={styles.preview}>
              <TaskRow
                title={t("sampleTitle")}
                status="TODO"
                labels={statusLabels}
                menuLabel={statuses("menu")}
                meta={
                  <>
                    <span>{t("sampleProject")}</span>
                    <span>{t("sampleDue")}</span>
                  </>
                }
              />
            </div>
          </>
        )}
        {step === 3 && (
          <>
            <p>{t("firstTaskDescription")}</p>
            <DeviceNotifications
              key={actorId}
              actorId={actorId}
              placement="welcome"
            />
            {canInstall && (
              <Button
                variant="ghost"
                onClick={async () => {
                  await promptInstall();
                  requestAnimationFrame(() => {
                    if (document.activeElement === document.body)
                      continueButton.current?.focus();
                  });
                }}
              >
                {t("installApp")}
              </Button>
            )}
          </>
        )}
      </section>
      {error && (
        <div role="alert" className={styles.error}>
          <p>{t(`errors.${error}`)}</p>
          <Button
            variant="secondary"
            disabled={blocked}
            onClick={() => void finish()}
          >
            {t("retry")}
          </Button>
        </div>
      )}
      <div className={styles.actions}>
        {step > 1 ? (
          <Button
            id="welcome-back"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setStep(step - 1);
              requestAnimationFrame(() =>
                document.getElementById("welcome-heading")?.focus(),
              );
            }}
          >
            {t("back")}
          </Button>
        ) : (
          <span />
        )}
        <Button
          id="welcome-continue"
          ref={continueButton}
          variant="primary"
          disabled={blocked}
          loading={finishing}
          onClick={() => {
            if (step < 3) {
              setStep(step + 1);
              requestAnimationFrame(() =>
                document.getElementById("welcome-heading")?.focus(),
              );
            } else void finish();
          }}
        >
          {t(step === 3 ? "finish" : "continue")}
        </Button>
      </div>
    </div>
  );
}
