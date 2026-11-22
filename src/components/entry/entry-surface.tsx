"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { BrandWordmark } from "../brand-wordmark";
import { PreferencesControls } from "../preferences-controls";
import styles from "./entry.module.css";

export function EntrySurface({
  children,
  languageControl = false,
}: {
  children: ReactNode;
  languageControl?: boolean;
}) {
  const t = useTranslations("App");
  return (
    <main className={styles.canvas}>
      <div className={styles.contour} aria-hidden="true" />
      <div className={styles.card}>
        {languageControl && (
          <div className={styles.corner}>
            <PreferencesControls fields={["locale"]} />
          </div>
        )}
        <header className={styles.brand}>
          <h1>
            <BrandWordmark alt={t("brand")} className={styles.wordmark} />
          </h1>
          <p>{t("description")}</p>
        </header>
        {children}
      </div>
    </main>
  );
}
