import { describe, expect, test } from "vitest";
import {
  isLocale,
  parseThemePreferenceCookie,
  preferencesPatchSchema,
  resolvePreferences,
  type PreferenceSources,
} from "../../src/lib/preferences";

describe("preference source precedence", () => {
  test("active profile overrides conflicting cookies and browser choices", () => {
    const profile = Object.freeze({
      active: true,
      locale: "ar",
      theme: "SYSTEM",
    } as const);
    expect(
      resolvePreferences({
        profile,
        localeCookie: "en",
        themeCookie: "dark",
        acceptLanguage: "en-US",
      }),
    ).toEqual({ locale: "ar", theme: "SYSTEM" });
  });

  test("inactive profiles have no authority over anonymous choices", () => {
    expect(
      resolvePreferences({
        profile: { active: false, locale: "ar", theme: "DARK" },
        localeCookie: "en",
        themeCookie: "light",
        acceptLanguage: "ar",
      }),
    ).toEqual({ locale: "en", theme: "LIGHT" });
  });

  test("absent sources default to English and the system theme", () => {
    expect(resolvePreferences({})).toEqual({ locale: "en", theme: "SYSTEM" });
    expect(
      resolvePreferences({
        profile: null,
        localeCookie: "fr",
        themeCookie: "sepia",
        acceptLanguage: null,
      }),
    ).toEqual({ locale: "en", theme: "SYSTEM" });
  });

  test("malformed profile fields cannot enter document attributes", () => {
    const profile = {
      active: true,
      locale: 'ar" onclick="bad',
      theme: "invalid",
    } as unknown as NonNullable<PreferenceSources["profile"]>;
    expect(
      resolvePreferences({ profile, localeCookie: "ar", themeCookie: "dark" }),
    ).toEqual({ locale: "ar", theme: "DARK" });
  });

  test.each([
    ["ar-BH, en-US;q=0.8", "ar"],
    ["en;q=0.2, ar;q=0.9", "ar"],
    ["ar;q=0.7, en;q=0.7", "ar"],
    ["fr, AR-sa;q=0.8", "ar"],
    ["ar;q=0, en;q=1", "en"],
    ["ar;q=2, en;q=0.5", "en"],
    ["ar;q=NaN, en", "en"],
    ["ar;q=0.5;q=1, en", "en"],
    ["ar;q=0.1234, en", "en"],
    ["ar_invalid, en", "en"],
    ["fr-FR, *;q=0.5", "en"],
    ["ar;q=1.000", "ar"],
    ["", "en"],
  ] as const)(
    "negotiates browser language %j as %s",
    (acceptLanguage, locale) => {
      expect(resolvePreferences({ acceptLanguage }).locale).toBe(locale);
    },
  );

  test.each(["SYSTEM", "LIGHT", "DARK", "system", "light", "dark"])(
    "accepts the supported theme cookie %s",
    (value) => {
      expect(parseThemePreferenceCookie(value)).toBe(value.toUpperCase());
    },
  );
  test.each([null, undefined, 0, "", "dark ", "Dark", "dArK", "sepia"])(
    "ignores invalid theme cookie %j",
    (value) => {
      expect(parseThemePreferenceCookie(value)).toBeNull();
    },
  );
  test.each([
    ["en", true],
    ["ar", true],
    ["AR", false],
    ["en-US", false],
    [null, false],
    [0, false],
  ] as const)("validates locale cookie %j", (value, valid) => {
    expect(isLocale(value)).toBe(valid);
  });
});

describe("preference patch boundary", () => {
  test.each([
    { locale: "ar" },
    { theme: "SYSTEM" },
    { locale: "en", theme: "DARK" },
  ])("accepts a nonempty supported patch %j", (patch) => {
    expect(preferencesPatchSchema.parse(patch)).toEqual(patch);
  });
  test.each([
    null,
    [],
    "ar",
    {},
    { locale: undefined },
    { theme: undefined },
    { locale: "fr" },
    { locale: "AR" },
    { theme: "dark" },
    { locale: null },
    { theme: null },
    { locale: "ar", userId: "other" },
    { theme: "DARK", role: "ADMIN" },
    { theme: "SYSTEM", updatedAt: "2026-10-28" },
  ])("rejects invalid or extra fields %j", (patch) => {
    expect(preferencesPatchSchema.safeParse(patch).success).toBe(false);
  });
});
