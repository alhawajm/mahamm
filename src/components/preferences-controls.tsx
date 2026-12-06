"use client";

import { useTranslations } from "next-intl";
import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type ChangeEvent,
} from "react";
import type { PreferencesPatch } from "../lib/preferences";
import { usePreferences } from "./preferences-provider";

const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function PreferencesControls({
  fields = ["locale", "theme"],
  idPrefix = "preference",
  disabled = false,
}: {
  fields?: readonly ("locale" | "theme")[];
  idPrefix?: string;
  disabled?: boolean;
}) {
  const t = useTranslations("Preferences");
  const {
    preferences,
    saving,
    saved,
    error,
    prepareLanguageOptions,
    update,
    retry,
  } = usePreferences();
  const hydrated = useSyncExternalStore(subscribe, clientReady, serverReady);
  const busy = disabled || !hydrated || saving;
  const showLanguage = fields.includes("locale");
  const languageId = `${idPrefix}-language`;
  const themeId = `${idPrefix}-theme`;
  const lastControl = useRef<HTMLSelectElement | null>(null);
  useEffect(() => {
    if (showLanguage) prepareLanguageOptions();
  }, [prepareLanguageOptions, showLanguage]);
  useEffect(() => {
    if (
      !saving &&
      lastControl.current &&
      document.activeElement === document.body
    ) {
      lastControl.current.focus({ preventScroll: true });
    }
  }, [saving]);
  const change = async (
    event: ChangeEvent<HTMLSelectElement>,
    patch: PreferencesPatch,
  ) => {
    lastControl.current = event.currentTarget;
    await update(patch);
  };
  return (
    <div
      className="preferences-controls"
      data-single-field={fields.length === 1 || undefined}
      aria-busy={busy}
    >
      {showLanguage && (
        <label className="preference-field" htmlFor={languageId}>
          <span>{t("language")}</span>
          <select
            id={languageId}
            value={preferences.locale}
            disabled={busy}
            onChange={(event) =>
              void change(event, {
                locale: event.currentTarget.value === "ar" ? "ar" : "en",
              })
            }
          >
            <option value="en" lang="en">
              {t("english")}
            </option>
            <option value="ar" lang="ar">
              {t("arabic")}
            </option>
          </select>
        </label>
      )}
      {fields.includes("theme") && (
        <label className="preference-field" htmlFor={themeId}>
          <span>{t("appearance")}</span>
          <select
            id={themeId}
            value={preferences.theme}
            disabled={busy}
            onChange={(event) =>
              void change(event, {
                theme:
                  event.currentTarget.value === "DARK"
                    ? "DARK"
                    : event.currentTarget.value === "LIGHT"
                      ? "LIGHT"
                      : "SYSTEM",
              })
            }
          >
            <option value="SYSTEM">{t("system")}</option>
            <option value="LIGHT">{t("light")}</option>
            <option value="DARK">{t("dark")}</option>
          </select>
        </label>
      )}
      <div className="preference-feedback">
        {error ? (
          <div role="alert" className="text-app-danger">
            <p>{t(`errors.${error}`)}</p>
            <button
              type="button"
              className="preference-retry"
              onClick={() => void retry()}
            >
              {t("retry")}
            </button>
          </div>
        ) : (
          <p role="status">{saving ? t("saving") : saved ? t("saved") : ""}</p>
        )}
      </div>
    </div>
  );
}
