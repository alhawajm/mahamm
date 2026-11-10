"use client";

import * as Direction from "radix-ui/direction";
import { useEffect, useState } from "react";
import { NextIntlClientProvider, useTranslations } from "next-intl";
import Link from "next/link";
import en from "../../../messages/en.json";
import ar from "../../../messages/ar.json";
import { usePreferences } from "../../components/preferences-provider";
import { ToastProvider } from "../../components/ui/overlays";
import type { Theme } from "../../lib/preferences";
import { ComponentGallery } from "./gallery";
import { DailyExample } from "./daily-example";
import styles from "./dev.module.css";

/** Preview choices are temporary; this route never saves staff preferences. */
export function DevFrame({ view }: { view: "components" | "preview" }) {
  const { preferences } = usePreferences();
  const [locale, setLocale] = useState(preferences.locale);
  const [theme, setTheme] = useState(preferences.theme);
  useEffect(() => {
    const root = document.documentElement;
    const previous = {
      lang: root.lang,
      dir: root.dir,
      theme: root.dataset.theme,
      preference: root.dataset.themePreference,
      colorScheme: root.style.colorScheme,
    };
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      root.lang = locale;
      root.dir = locale === "ar" ? "rtl" : "ltr";
      root.dataset.themePreference = theme;
      root.dataset.theme =
        theme === "DARK" || (theme === "SYSTEM" && media.matches)
          ? "dark"
          : "light";
      root.style.colorScheme = root.dataset.theme;
    };
    apply();
    media.addEventListener("change", apply);
    return () => {
      media.removeEventListener("change", apply);
      root.lang = previous.lang;
      root.dir = previous.dir;
      if (previous.theme) root.dataset.theme = previous.theme;
      else delete root.dataset.theme;
      if (previous.preference)
        root.dataset.themePreference = previous.preference;
      else delete root.dataset.themePreference;
      root.style.colorScheme = previous.colorScheme;
    };
  }, [locale, theme]);
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "ar" ? ar : en}
      timeZone="Asia/Bahrain"
    >
      <Direction.Provider dir={locale === "ar" ? "rtl" : "ltr"}>
        <FrameContent
          view={view}
          locale={locale}
          theme={theme}
          setLocale={setLocale}
          setTheme={setTheme}
        />
      </Direction.Provider>
    </NextIntlClientProvider>
  );
}

function FrameContent({
  view,
  locale,
  theme,
  setLocale,
  setTheme,
}: {
  view: "components" | "preview";
  locale: "en" | "ar";
  theme: Theme;
  setLocale: (locale: "en" | "ar") => void;
  setTheme: (theme: Theme) => void;
}) {
  const t = useTranslations("Ui");
  return (
    <ToastProvider viewportLabel={t("toastRegion")} closeLabel={t("close")}>
      <div className={styles.frame}>
        <header className={styles.toolbar}>
          <p>{t("sample")}</p>
          <nav className={styles.links} aria-label={t("preview.gallery")}>
            <Link
              href="/dev/preview"
              aria-current={view === "preview" ? "page" : undefined}
            >
              {t("preview.title")}
            </Link>
            <Link
              href="/dev/components"
              aria-current={view === "components" ? "page" : undefined}
            >
              {t("preview.gallery")}
            </Link>
          </nav>
          <div className={styles.choices}>
            <label>
              {t("language")}
              <select
                aria-label={t("language")}
                value={locale}
                onChange={(event) =>
                  setLocale(event.target.value as "en" | "ar")
                }
              >
                <option value="en">{t("english")}</option>
                <option value="ar">{t("arabic")}</option>
              </select>
            </label>
            <label>
              {t("appearance")}
              <select
                aria-label={t("appearance")}
                value={theme}
                onChange={(event) => setTheme(event.target.value as Theme)}
              >
                <option value="SYSTEM">{t("system")}</option>
                <option value="LIGHT">{t("light")}</option>
                <option value="DARK">{t("dark")}</option>
              </select>
            </label>
          </div>
        </header>
        {view === "components" ? (
          <ComponentGallery locale={locale} />
        ) : (
          <DailyExample />
        )}
      </div>
    </ToastProvider>
  );
}
