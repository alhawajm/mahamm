import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { getMessages, getTranslations } from "next-intl/server";
import iconSource from "../../public/icons/source.json";
import { PreferencesProvider } from "../components/preferences-provider";
import { phoneCaptureStartup } from "../features/capture/phone-startup";
import { homeStatusStartup } from "../features/my-day/home-startup";
import { installBootstrap } from "../features/pwa/install-bootstrap";
import { getPresentation } from "../server/presentation";
import { getPublicCatalogs } from "../server/public-messages";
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
  const [{ preferences, authenticated }, requestHeaders] = await Promise.all([
    getPresentation(),
    headers(),
  ]);
  const { locale } = preferences;
  const nonce = requestHeaders.get("x-nonce") ?? undefined;
  const catalog = authenticated
    ? { authenticated: true as const, workspaceMessages: await getMessages() }
    : {
        authenticated: false as const,
        publicMessages: await getPublicCatalogs(),
      };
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
            __html:
              themeBootstrap +
              (authenticated ? phoneCaptureStartup + homeStatusStartup : ""),
          }}
        />
        <script id="install-bootstrap" nonce={nonce}>
          {installBootstrap}
        </script>
      </head>
      <body>
        <PreferencesProvider initial={preferences} {...catalog}>
          {children}
        </PreferencesProvider>
      </body>
    </html>
  );
}
