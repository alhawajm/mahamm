"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useTransition,
} from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";
import type { Preferences, PreferencesPatch } from "../lib/preferences";

type SaveError =
  "invalidInput" | "unauthenticated" | "forbidden" | "conflict" | "unavailable";
type PreferenceContext = {
  preferences: Preferences;
  saving: boolean;
  saved: boolean;
  error: SaveError | null;
  update(patch: PreferencesPatch): Promise<boolean>;
  retry(): Promise<boolean>;
};
const Context = createContext<PreferenceContext | null>(null);

function apply(preferences: Preferences) {
  const root = document.documentElement;
  root.lang = preferences.locale;
  root.dir = preferences.locale === "ar" ? "rtl" : "ltr";
  root.dataset.themePreference = preferences.theme;
  root.dataset.theme =
    preferences.theme === "DARK" ||
    (preferences.theme === "SYSTEM" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches)
      ? "dark"
      : "light";
  root.style.colorScheme = root.dataset.theme;
  const color = getComputedStyle(root).getPropertyValue("--color-bg").trim();
  const metas = document.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  for (const meta of metas)
    if (color) {
      meta.content = color;
      meta.removeAttribute("media");
    }
}

function saveDevicePreferences(preferences: Preferences) {
  const options = `; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  document.cookie = `NEXT_LOCALE=${preferences.locale}${options}`;
  document.cookie = `MAHAMM_THEME=${preferences.theme.toLowerCase()}${options}`;
}

export function PreferencesProvider({
  initial,
  authenticated,
  children,
}: {
  initial: Preferences;
  authenticated: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [preferences, setPreferences] = useState(initial);
  const [serverSnapshot, setServerSnapshot] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<SaveError | null>(null);
  const [failedPatch, setFailedPatch] = useState<PreferencesPatch | null>(null);

  // A refreshed server profile can replace the initial request without remounting.
  if (initial !== serverSnapshot) {
    setServerSnapshot(initial);
    setPreferences(initial);
  }

  useEffect(() => {
    apply(preferences);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const changed = () => {
      if (preferences.theme === "SYSTEM") apply(preferences);
    };
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, [preferences]);

  const update = useCallback(
    async (patch: PreferencesPatch) => {
      if (saving || refreshing) return false;
      const previous = preferences;
      const next = { ...previous, ...patch };
      setPreferences(next);
      apply(next);
      setSaved(false);
      setError(null);
      setFailedPatch(null);
      if (!authenticated) {
        saveDevicePreferences(next);
        setSaved(true);
        startRefresh(() => router.refresh());
        return true;
      }
      setSaving(true);
      let failure: SaveError = "unavailable";
      try {
        const response = await fetch("/api/me/preferences", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!response.ok) {
          failure =
            response.status === 400
              ? "invalidInput"
              : response.status === 401
                ? "unauthenticated"
                : response.status === 403
                  ? "forbidden"
                  : response.status === 409
                    ? "conflict"
                    : "unavailable";
          throw new Error("Preference save failed.");
        }
        const result: unknown = await response.json();
        if (
          !result ||
          typeof result !== "object" ||
          !("locale" in result) ||
          !("theme" in result) ||
          (result.locale !== "en" && result.locale !== "ar") ||
          (result.theme !== "SYSTEM" &&
            result.theme !== "LIGHT" &&
            result.theme !== "DARK")
        )
          throw new Error("Invalid preference response.");
        const confirmed: Preferences = {
          locale: result.locale,
          theme: result.theme,
        };
        setPreferences(confirmed);
        apply(confirmed);
        setSaved(true);
        startRefresh(() => router.refresh());
        return true;
      } catch {
        setPreferences(previous);
        apply(previous);
        setError(failure);
        setFailedPatch(patch);
        return false;
      } finally {
        setSaving(false);
      }
    },
    [authenticated, preferences, router, saving, refreshing],
  );

  return (
    <Context.Provider
      value={{
        preferences,
        saving: saving || refreshing,
        saved,
        error,
        update,
        retry: () =>
          failedPatch ? update(failedPatch) : Promise.resolve(false),
      }}
    >
      <NextIntlClientProvider
        locale={preferences.locale}
        messages={preferences.locale === "ar" ? ar : en}
        timeZone="Asia/Bahrain"
      >
        {children}
      </NextIntlClientProvider>
    </Context.Provider>
  );
}

export function usePreferences() {
  const context = useContext(Context);
  if (!context) throw new Error("PreferencesProvider is required.");
  return context;
}
