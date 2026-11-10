import { z } from "zod";

export type Locale = "en" | "ar";
export type ThemePreference = "SYSTEM" | "LIGHT" | "DARK";
export type Theme = ThemePreference;

export interface Preferences {
  readonly locale: Locale;
  readonly theme: ThemePreference;
}

export type PreferencesPatch = Readonly<Partial<Preferences>>;

export const preferencesPatchSchema = z
  .object({
    locale: z.enum(["en", "ar"]).optional(),
    theme: z.enum(["SYSTEM", "LIGHT", "DARK"]).optional(),
  })
  .strict()
  .refine((value) => value.locale !== undefined || value.theme !== undefined);

export const PREFERENCE_COOKIES = {
  locale: "NEXT_LOCALE",
  theme: "MAHAMM_THEME",
} as const;
export const PREFERENCE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

export function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "ar";
}

export function parseThemePreferenceCookie(
  value: unknown,
): ThemePreference | null {
  if (typeof value !== "string") return null;
  if (!["SYSTEM", "LIGHT", "DARK", "system", "light", "dark"].includes(value))
    return null;
  const normalized = value.toUpperCase();
  return normalized as ThemePreference;
}

export interface PreferenceSources {
  readonly profile?: (Preferences & { readonly active: boolean }) | null;
  readonly localeCookie?: string | null;
  readonly themeCookie?: string | null;
  readonly acceptLanguage?: string | null;
}

function browserLocale(acceptLanguage: string | null | undefined): Locale {
  const candidates: { locale: Locale; quality: number; order: number }[] = [];
  for (const [order, entry] of (acceptLanguage ?? "").split(",").entries()) {
    const [range, ...parameters] = entry.trim().split(";");
    if (!/^[a-z]{1,8}(?:-[a-z0-9]{1,8})*$/i.test(range)) continue;
    const locale = range.split("-")[0].toLowerCase();
    if (!isLocale(locale)) continue;
    const weights = parameters.filter((part) => /^\s*q\s*=/i.test(part));
    if (weights.length > 1) continue;
    const weight = weights[0]?.split("=")[1].trim();
    if (
      weight !== undefined &&
      !/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(weight)
    )
      continue;
    const quality = weight === undefined ? 1 : Number(weight);
    if (quality > 0) candidates.push({ locale, quality, order });
  }
  candidates.sort((a, b) => b.quality - a.quality || a.order - b.order);
  return candidates[0]?.locale ?? "en";
}

/** Profile values are authoritative; browser choices never update the profile. */
export function resolvePreferences(sources: PreferenceSources): Preferences {
  const profile = sources.profile?.active === true ? sources.profile : null;
  return {
    locale:
      profile && isLocale(profile.locale)
        ? profile.locale
        : isLocale(sources.localeCookie)
          ? sources.localeCookie
          : browserLocale(sources.acceptLanguage),
    theme:
      (profile && parseThemePreferenceCookie(profile.theme)) ||
      parseThemePreferenceCookie(sources.themeCookie) ||
      "SYSTEM",
  };
}
