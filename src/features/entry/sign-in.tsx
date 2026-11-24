"use client";

import { useState, useSyncExternalStore } from "react";
import { signIn } from "next-auth/react";
import { useTranslations } from "next-intl";
import { Button } from "../../components/ui/controls";
import styles from "../../components/entry/entry.module.css";
import { usePersonalAccess } from "./personal-access";

const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function SignIn({
  microsoftAvailable,
  personalAvailable,
  fixtureAvailable,
  initialError,
  redirectTo,
  personalDestination,
}: {
  microsoftAvailable: boolean;
  personalAvailable: boolean;
  fixtureAvailable: boolean;
  initialError: "denied" | "error" | null;
  redirectTo: string;
  personalDestination: string;
}) {
  const t = useTranslations("SignIn");
  const personal = useTranslations("PersonalAccess");
  const passkey = usePersonalAccess(personalDestination);
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [persona, setPersona] = useState("ali");
  async function start(fixture: boolean) {
    if (!ready || loading || passkey.busy) return;
    setLoading(true);
    setError(null);
    try {
      if (fixture && fixtureAvailable)
        await signIn("test-persona", { persona, redirectTo });
      else if (microsoftAvailable)
        await signIn("microsoft-entra-id", { redirectTo });
    } catch {
      setError("error");
      setLoading(false);
    }
  }
  return (
    <>
      <div className={`${styles.signin} ${styles.stack}`}>
        {error && (
          <p role="alert" className={styles.error}>
            {error === "denied" && personalAvailable
              ? personal("workDenied")
              : t(error)}
          </p>
        )}
        <Button
          variant="primary"
          disabled={!ready || !microsoftAvailable || passkey.busy}
          loading={loading}
          onClick={() => void start(false)}
        >
          {t("button")}
        </Button>
        {!microsoftAvailable && !fixtureAvailable && (
          <p className={styles.hint}>{t("unavailable")}</p>
        )}
        {personalAvailable && (
          <>
            <Button
              id="personal-passkey-sign-in"
              disabled={!ready || loading || !passkey.online}
              loading={passkey.busy}
              onClick={() => {
                setError(null);
                void passkey.start({ kind: "sign-in" });
              }}
            >
              {personal("passkey")}
            </Button>
            {!passkey.online ? (
              <p className={styles.hint} role="status">
                {personal("offline")}
              </p>
            ) : (
              passkey.problem && (
                <p className={styles.error} role="alert">
                  {personal(passkey.problem)}
                </p>
              )
            )}
          </>
        )}
      </div>
      {fixtureAvailable && (
        <section className={styles.development}>
          <h2>{t("testTitle")}</h2>
          <p className={styles.hint}>{t("testDescription")}</p>
          <label htmlFor="test-persona">
            {t("testPersona")}
            <select
              id="test-persona"
              value={persona}
              disabled={!ready || loading}
              onChange={(event) => setPersona(event.target.value)}
            >
              <option value="ali">{t("ali")}</option>
              <option value="sara">{t("sara")}</option>
            </select>
          </label>
          <Button
            id="test-sign-in"
            disabled={!ready || passkey.busy}
            loading={loading}
            onClick={() => void start(true)}
          >
            {t("testButton")}
          </Button>
        </section>
      )}
    </>
  );
}
