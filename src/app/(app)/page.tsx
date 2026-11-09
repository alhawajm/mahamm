import Image from "next/image";
import { getTranslations } from "next-intl/server";

export default async function HomePage() {
  const t = await getTranslations("App");

  return (
    <main className="grid min-h-dvh place-items-center bg-app-bg p-4 text-app-text">
      <div className="flex max-w-content flex-col items-center gap-4 text-center">
        <Image
          src="/brand/raedat-app-icon.svg"
          alt={t("brand")}
          width={72}
          height={72}
          priority
          unoptimized
        />
        <h1 className="text-app-xl font-strong">{t("name")}</h1>
        <p className="text-app-base text-app-text-muted">{t("description")}</p>
      </div>
    </main>
  );
}
