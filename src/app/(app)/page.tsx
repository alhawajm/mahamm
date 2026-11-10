"use client";
import { useTranslations } from "next-intl";
import { BrandWordmark } from "../../components/brand-wordmark";
import { PreferencesControls } from "../../components/preferences-controls";

export default function HomePage() {
  const t = useTranslations("App");

  return (
    <main className="grid min-h-dvh place-items-center bg-app-bg p-4 text-app-text">
      <div className="flex max-w-content flex-col items-center gap-4 text-center">
        <BrandWordmark alt={t("brand")} priority />
        <h1 className="text-app-xl font-strong">{t("name")}</h1>
        <p className="text-app-base text-app-text-muted">{t("description")}</p>
        <PreferencesControls />
      </div>
    </main>
  );
}
