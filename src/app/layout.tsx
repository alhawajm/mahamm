import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import iconSource from "../../public/icons/source.json";
import { PreferencesProvider } from "../components/preferences-provider";
import { phoneCaptureStartup } from "../features/capture/phone-startup";
import { installBootstrap } from "../features/pwa/install-bootstrap";
import { getPresentation } from "../server/presentation";
import { montserrat, tajawal } from "./fonts";
import { themeBootstrap } from "./theme-bootstrap";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("App");

  return {
    title: t("name"),
    description: t("description"),
    icons: {
      icon: [
        {
          url: "/icons/favicon.ico",
          sizes: "16x16 32x32 48x48",
          type: "image/x-icon",
        },
        { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      ],
      apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
    },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const { preferences } = await getPresentation();
  const light = iconSource.colors.backgroundColor;
  const dark = iconSource.colors.darkBackgroundColor;
  return {
    themeColor:
      preferences.theme === "SYSTEM"
        ? [
            { media: "(prefers-color-scheme: light)", color: light },
            { media: "(prefers-color-scheme: dark)", color: dark },
          ]
        : preferences.theme === "DARK"
          ? dark
          : light,
  };
}

export default async function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const { preferences, authenticated } = await getPresentation();
  const theme =
    preferences.theme === "SYSTEM"
      ? undefined
      : preferences.theme.toLowerCase();

  return (
    <html
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
      data-theme={theme}
      data-theme-preference={preferences.theme}
      suppressHydrationWarning
      className={`${tajawal.variable} ${montserrat.variable}`}
    >
      <head>
        <script
          id="theme-bootstrap"
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: themeBootstrap + (authenticated ? phoneCaptureStartup : ""),
          }}
        />
        <script id="install-bootstrap" nonce={nonce}>
          {installBootstrap}
        </script>
      </head>
      <body>
        <PreferencesProvider
          initial={preferences}
          initialMessages={messages}
          authenticated={authenticated}
        >
          {children}
        </PreferencesProvider>
      </body>
    </html>
  );
}
