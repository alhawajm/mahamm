import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";

import { montserrat, tajawal } from "./fonts";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("App");

  return {
    title: t("name"),
    description: t("description"),
    icons: { icon: "/brand/raedat-app-icon.svg" },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  const locale = await getLocale();
  const preference = (await cookies()).get("MAHAMM_THEME")?.value;
  const theme =
    preference === "light" || preference === "dark" ? preference : undefined;

  return (
    <html
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
      data-theme={theme}
      className={`${tajawal.variable} ${montserrat.variable}`}
    >
      <body>{children}</body>
    </html>
  );
}
