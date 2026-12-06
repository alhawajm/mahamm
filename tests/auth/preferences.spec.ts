import { PrismaPg } from "@prisma/adapter-pg";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type Request,
} from "@playwright/test";

import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import { PrismaClient } from "../../src/generated/prisma/client";

type Locale = "en" | "ar";
type Theme = "SYSTEM" | "LIGHT" | "DARK";

const origin = "http://localhost:3104";
const preferencePath = "/api/me/preferences";
// Development RSC compilation can outlast the default assertion timeout.
const refreshTimeout = 15_000;
const labels = {
  en: { language: "Language", appearance: "Appearance" },
  ar: { language: "اللغة", appearance: "المظهر" },
} as const;

function requireTestDatabase(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (value) {
    try {
      const url = new URL(value);
      if (
        ["postgres:", "postgresql:"].includes(url.protocol) &&
        decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
      ) {
        return value;
      }
    } catch {
      // Connection strings must never appear in test errors.
    }
  }
  throw new Error("Preference tests require an explicit PostgreSQL _test URL.");
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5_000,
  }),
  log: [],
  errorFormat: "minimal",
});

function preferences(id: string) {
  return database.user.findUniqueOrThrow({
    where: { id },
    select: {
      locale: true,
      theme: true,
      role: true,
      active: true,
      updatedAt: true,
    },
  });
}

type Snapshot = Awaited<ReturnType<typeof preferences>>;
let original: { ali: Snapshot; sara: Snapshot } | undefined;

async function signIn(request: APIRequestContext, persona = "ali") {
  const csrfResponse = await request.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf: unknown = await csrfResponse.json();
  if (
    !csrf ||
    typeof csrf !== "object" ||
    !("csrfToken" in csrf) ||
    typeof csrf.csrfToken !== "string" ||
    !csrf.csrfToken
  ) {
    throw new Error("The isolated sign-in endpoint did not return CSRF data.");
  }
  const response = await request.post("/api/auth/callback/test-persona", {
    headers: { Origin: origin, "X-Auth-Return-Redirect": "1" },
    form: { persona, csrfToken: csrf.csrfToken, callbackUrl: origin },
    maxRedirects: 0,
  });
  expect(response.status()).toBeLessThan(500);
  const metadata: unknown = await response.json();
  if (
    !metadata ||
    typeof metadata !== "object" ||
    !("url" in metadata) ||
    typeof metadata.url !== "string"
  ) {
    throw new Error("The isolated sign-in endpoint returned no destination.");
  }
  const destination = new URL(metadata.url, origin);
  expect(destination.origin).toBe(origin);
  expect(destination.searchParams.get("error")).toBeNull();
}

async function expectPreferences(page: Page, locale: Locale, theme: Theme) {
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page.locator("html")).toHaveAttribute(
    "dir",
    locale === "ar" ? "rtl" : "ltr",
  );
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme-preference",
    theme,
  );
  if (!(await page.locator("#preference-language").isVisible())) {
    await page
      .locator(
        "#account-menu-trigger:visible, #phone-account-menu-trigger:visible",
      )
      .click();
  }
  await expect(
    page.getByRole("combobox", { name: labels[locale].language, exact: true }),
  ).toHaveValue(locale);
  await expect(
    page.getByRole("combobox", {
      name: labels[locale].appearance,
      exact: true,
    }),
  ).toHaveValue(theme);
}

test.describe("self-only profile preferences through isolated fixture sign-in", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    await seedDatabase(database);
  });

  test.beforeEach(async () => {
    original = {
      ali: await preferences(SEED_IDS.users.ali),
      sara: await preferences(SEED_IDS.users.sara),
    };
  });

  test.afterEach(async () => {
    const saved = original;
    if (!saved) return;
    try {
      expect(await preferences(SEED_IDS.users.sara)).toEqual(saved.sara);
    } finally {
      await database.user.update({
        where: { id: SEED_IDS.users.ali },
        data: saved.ali,
      });
      await database.user.update({
        where: { id: SEED_IDS.users.sara },
        data: saved.sara,
      });
      original = undefined;
    }
  });

  test.afterAll(async () => {
    await database.$disconnect();
  });

  for (const width of [375, 1440]) {
    for (const targetLocale of ["en", "ar"] as const) {
      test(`${width}px / ${targetLocale}: profile wins over cookies and UI changes survive a fresh sign-in`, async ({
        browser,
        context,
        page,
      }) => {
        const startLocale: Locale = targetLocale === "ar" ? "en" : "ar";
        await database.user.update({
          where: { id: SEED_IDS.users.ali },
          data: { locale: startLocale, theme: "SYSTEM" },
        });
        await page.setViewportSize({ width, height: 1000 });
        await page.emulateMedia({ colorScheme: "dark" });
        await signIn(context.request);
        await context.addCookies([
          { name: "NEXT_LOCALE", value: targetLocale, url: origin },
          { name: "MAHAMM_THEME", value: "light", url: origin },
        ]);
        await page.goto("/");
        await expectPreferences(page, startLocale, "SYSTEM");
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          "dark",
        );

        const languageSave = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === preferencePath &&
            response.request().method() === "PATCH",
        );
        await page.locator("#preference-language").focus();
        await page.locator("#preference-language").selectOption(targetLocale);
        expect((await languageSave).status()).toBe(200);
        await expectPreferences(page, targetLocale, "SYSTEM");
        await expect(page.locator("#preference-language")).toBeEnabled({
          timeout: refreshTimeout,
        });
        await expect(page.locator("#preference-language")).toBeFocused();
        await expect(page.locator("#preference-theme")).toBeEnabled({
          timeout: refreshTimeout,
        });
        const themeSave = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === preferencePath &&
            response.request().method() === "PATCH",
        );
        await page.locator("#preference-theme").focus();
        await page.locator("#preference-theme").selectOption("LIGHT");
        expect((await themeSave).status()).toBe(200);
        await expectPreferences(page, targetLocale, "LIGHT");
        await expect(page.locator("#preference-theme")).toBeEnabled({
          timeout: refreshTimeout,
        });
        await expect(page.locator("#preference-theme")).toBeFocused();
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          "light",
        );
        expect(await preferences(SEED_IDS.users.ali)).toMatchObject({
          locale: targetLocale,
          theme: "LIGHT",
        });
        await page.reload();
        await expectPreferences(page, targetLocale, "LIGHT");

        const fresh = await browser.newContext({
          baseURL: origin,
          viewport: { width, height: 1000 },
          colorScheme: "dark",
        });
        try {
          await signIn(fresh.request);
          const freshPage = await fresh.newPage();
          await freshPage.goto("/");
          await expectPreferences(freshPage, targetLocale, "LIGHT");
          await expect(freshPage.locator("html")).toHaveAttribute(
            "data-theme",
            "light",
          );
        } finally {
          await fresh.close();
        }
      });
    }
  }

  test("authoritative refresh restores original profile values after another device changes them", async ({
    context,
    page,
  }) => {
    await database.user.update({
      where: { id: SEED_IDS.users.ali },
      data: { locale: "en", theme: "LIGHT" },
    });
    await signIn(context.request);
    await page.goto("/");
    await expectPreferences(page, "en", "LIGHT");

    let refreshResumed = false;
    let intercepted = false;
    await page.route(
      (url) => url.origin === origin && url.pathname === "/",
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const isRefresh =
          request.headers().rsc === "1" || url.searchParams.has("_rsc");
        if (!isRefresh || intercepted) return route.continue();
        intercepted = true;
        // A second device restores the original profile before SSR reads it.
        await database.user.update({
          where: { id: SEED_IDS.users.ali },
          data: { locale: "en", theme: "LIGHT" },
        });
        await route.continue();
        refreshResumed = true;
      },
    );

    const save = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === preferencePath &&
        response.request().method() === "PATCH",
    );
    await page.locator("#preference-language").selectOption("ar");
    const accepted = await save;
    expect(accepted.status()).toBe(200);
    expect(await accepted.json()).toEqual({ locale: "ar", theme: "LIGHT" });
    await expect
      .poll(() => refreshResumed, { timeout: refreshTimeout })
      .toBe(true);
    await expect(page.locator("#preference-language")).toBeEnabled({
      timeout: refreshTimeout,
    });
    expect(await preferences(SEED_IDS.users.ali)).toMatchObject({
      locale: "en",
      theme: "LIGHT",
    });
    await expect(page.locator("#preference-language")).toHaveValue("en");
    await expectPreferences(page, "en", "LIGHT");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("a theme save succeeds while another device's language waits for refresh", async ({
    context,
    page,
  }) => {
    await database.user.update({
      where: { id: SEED_IDS.users.ali },
      data: { locale: "en", theme: "LIGHT" },
    });
    await signIn(context.request);
    const [, home] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/my-day" && response.ok(),
      ),
      page.goto("/"),
    ]);
    expect(home?.status()).toBe(200);

    // Keep deferred assets unavailable after the initial shell has loaded.
    const scriptAsset = (url: URL) =>
      url.origin === origin &&
      url.pathname.startsWith("/_next/static/chunks/") &&
      url.pathname.endsWith(".js");
    await page.route(scriptAsset, (route) => route.abort());
    await expectPreferences(page, "en", "LIGHT");
    await database.user.update({
      where: { id: SEED_IDS.users.ali },
      data: { locale: "ar" },
    });

    const releaseRefresh = Promise.withResolvers<void>();
    const isProfileRefresh = (request: Request) => {
      const url = new URL(request.url());
      return (
        url.origin === origin &&
        url.pathname === "/" &&
        (request.headers().rsc === "1" || url.searchParams.has("_rsc"))
      );
    };
    await page.route(
      (url) => url.origin === origin && url.pathname === "/",
      async (route) => {
        if (isProfileRefresh(route.request())) await releaseRefresh.promise;
        await route.continue();
      },
    );

    const appearance = page.locator("#preference-theme");
    try {
      const [accepted] = await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === preferencePath &&
            response.request().method() === "PATCH",
        ),
        page.waitForRequest(isProfileRefresh, { timeout: refreshTimeout }),
        appearance.selectOption("DARK"),
      ]);
      expect(accepted.status()).toBe(200);
      expect(await accepted.json()).toEqual({ locale: "ar", theme: "DARK" });
      await expectPreferences(page, "en", "DARK");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(appearance).toBeDisabled();

      await page.unroute(scriptAsset);
      releaseRefresh.resolve();
      await expect(appearance).toBeEnabled({ timeout: refreshTimeout });
      await expectPreferences(page, "ar", "DARK");
    } finally {
      releaseRefresh.resolve();
    }
  });

  test("account-menu appearance supports keyboard, live System changes and explicit overrides", async ({
    context,
    page,
  }) => {
    await database.user.update({
      where: { id: SEED_IDS.users.ali },
      data: { locale: "en", theme: "SYSTEM" },
    });
    await page.emulateMedia({ colorScheme: "light" });
    await signIn(context.request);
    await page.goto("/");
    await expectPreferences(page, "en", "SYSTEM");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const appearance = page.locator("#preference-theme");
    await appearance.focus();
    const save = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === preferencePath &&
        response.request().method() === "PATCH",
    );
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    expect((await save).status()).toBe(200);
    await expect(appearance).toHaveValue("DARK");
    await expect(appearance).toBeEnabled({ timeout: refreshTimeout });
    await expect(appearance).toBeFocused();
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await preferences(SEED_IDS.users.ali)).toMatchObject({
      theme: "DARK",
    });
  });

  for (const locale of ["en", "ar"] as const) {
    const changedField = locale === "en" ? "language" : "theme";
    test(`${locale}: a failed ${changedField} save rolls back, keeps cookies and retries`, async ({
      context,
      page,
    }) => {
      await database.user.update({
        where: { id: SEED_IDS.users.ali },
        data: { locale, theme: "LIGHT" },
      });
      await signIn(context.request);
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: origin },
        { name: "MAHAMM_THEME", value: "light", url: origin },
      ]);
      await page.goto("/");
      await expectPreferences(page, locale, "LIGHT");
      const before = await preferences(SEED_IDS.users.ali);
      let releaseFailure: (() => void) | undefined;
      const pending = new Promise<void>((resolve) => {
        releaseFailure = resolve;
      });
      let failNext = true;
      await page.route("**/api/me/preferences", async (route) => {
        if (!failNext) return route.continue();
        failNext = false;
        await pending;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "INTERNAL_ERROR" } }),
        });
      });
      const targetLocale: Locale = changedField === "language" ? "ar" : locale;
      const targetTheme: Theme = changedField === "theme" ? "DARK" : "LIGHT";
      try {
        if (changedField === "language") {
          await page.locator("#preference-language").selectOption(targetLocale);
        } else {
          await page.locator("#preference-theme").selectOption(targetTheme);
        }
        // Optimistic feedback must happen while the network response is held.
        await expectPreferences(page, targetLocale, targetTheme);
        await expect(page.locator("#preference-language")).toBeDisabled();
        await expect(page.locator("#preference-theme")).toBeDisabled();
        const cookies = await context.cookies(origin);
        expect(
          cookies.find((cookie) => cookie.name === "NEXT_LOCALE")?.value,
        ).toBe(locale);
        expect(
          cookies.find((cookie) => cookie.name === "MAHAMM_THEME")?.value,
        ).toBe("light");
      } finally {
        releaseFailure?.();
      }
      await expectPreferences(page, locale, "LIGHT");
      await expect(page.locator("#preference-language")).toBeEnabled();
      const retry = page.getByRole("button", { name: /Retry|إعادة المحاولة/ });
      const alert = page.getByRole("alert").filter({ has: retry });
      await expect(alert).toBeVisible();
      await expect(alert).not.toHaveText("");
      expect(await preferences(SEED_IDS.users.ali)).toEqual(before);
      const restoredCookies = await context.cookies(origin);
      expect(
        restoredCookies.find((cookie) => cookie.name === "NEXT_LOCALE")?.value,
      ).toBe(locale);
      expect(
        restoredCookies.find((cookie) => cookie.name === "MAHAMM_THEME")?.value,
      ).toBe("light");
      const retrySave = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === preferencePath &&
          response.request().method() === "PATCH",
      );
      await retry.click();
      expect((await retrySave).status()).toBe(200);
      await expectPreferences(page, targetLocale, targetTheme);
      await expect(alert).toBeHidden();
      await expect(page.locator("#preference-language")).toBeEnabled({
        timeout: refreshTimeout,
      });
      await expect(page.locator("#preference-theme")).toBeEnabled({
        timeout: refreshTimeout,
      });
      expect(await preferences(SEED_IDS.users.ali)).toMatchObject({
        locale: targetLocale,
        theme: targetTheme,
      });
    });
  }

  test("rejects unauthenticated, cross-origin and malformed preference writes", async ({
    request,
  }) => {
    const unauthenticated = await request.patch(preferencePath, {
      headers: { Origin: origin },
      data: { theme: "DARK" },
    });
    expect(unauthenticated.status()).toBe(401);
    await signIn(request);
    const before = await preferences(SEED_IDS.users.ali);
    const forbiddenOrigins: Record<string, string>[] = [
      {},
      { Origin: "https://untrusted.example" },
    ];
    for (const headers of forbiddenOrigins) {
      const response = await request.patch(preferencePath, {
        headers,
        data: { theme: "DARK" },
      });
      expect(response.status()).toBe(403);
    }
    const malformed = await request.patch(preferencePath, {
      headers: { Origin: origin, "Content-Type": "application/json" },
      data: "{",
    });
    expect(malformed.status()).toBe(400);
    for (const data of [
      { userId: SEED_IDS.users.sara, theme: "DARK" },
      { role: "ADMIN", locale: "ar" },
      { locale: "fr" },
      { theme: "dark" },
    ]) {
      const response = await request.patch(preferencePath, {
        headers: { Origin: origin },
        data,
      });
      expect(response.status()).toBe(400);
    }
    expect(await preferences(SEED_IDS.users.ali)).toEqual(before);
  });

  test("updates only the current user and mirrors canonical preference cookies", async ({
    request,
  }) => {
    await signIn(request);
    const response = await request.patch(preferencePath, {
      headers: { Origin: origin },
      data: { locale: "ar", theme: "DARK" },
    });
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ locale: "ar", theme: "DARK" });
    expect(await preferences(SEED_IDS.users.ali)).toMatchObject({
      locale: "ar",
      theme: "DARK",
    });
    const cookies = (await request.storageState()).cookies;
    expect(cookies.find((cookie) => cookie.name === "NEXT_LOCALE")?.value).toBe(
      "ar",
    );
    expect(
      cookies.find((cookie) => cookie.name === "MAHAMM_THEME")?.value,
    ).toBe("dark");
    const sessionResponse = await request.get("/api/auth/session");
    expect(sessionResponse.status()).toBe(200);
    const session: unknown = await sessionResponse.json();
    expect(session).toMatchObject({
      user: { id: SEED_IDS.users.ali, locale: "ar", theme: "DARK" },
    });
  });
});
