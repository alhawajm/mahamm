import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import { PrismaClient } from "../../src/generated/prisma/client";

const origin = "http://localhost:3104";
const completionPath = "/api/me/onboarding";
const refreshTimeout = 15_000;
const appRoutes = [
  "/",
  "/inbox",
  "/calendar",
  "/team",
  "/projects",
  "/review",
  "/settings",
  "/stats",
];

function requireTestDatabase(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (value) {
    try {
      const url = new URL(value);
      if (
        ["postgres:", "postgresql:"].includes(url.protocol) &&
        decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
      )
        return value;
    } catch {
      // Never put connection strings in test errors.
    }
  }
  throw new Error("Entry tests require a dedicated PostgreSQL _test database.");
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5_000,
  }),
  log: [],
  errorFormat: "minimal",
});

function userStates() {
  return database.user.findMany({
    orderBy: { id: "asc" },
    select: {
      id: true,
      locale: true,
      theme: true,
      role: true,
      active: true,
      onboardedAt: true,
      updatedAt: true,
      notificationPrefs: true,
    },
  });
}
type UserState = Awaited<ReturnType<typeof userStates>>[number];
let original: UserState[] = [];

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
  )
    throw new Error("The isolated auth endpoint returned no CSRF data.");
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
  )
    throw new Error("The isolated sign-in endpoint returned no destination.");
  const destination = new URL(metadata.url, origin);
  expect(destination.origin).toBe(origin);
  expect(destination.searchParams.get("error")).toBeNull();
}

async function expectStep(page: Page, step: number) {
  // The isolated development server compiles this route on its first sign-in.
  await expect(page).toHaveURL(origin + "/welcome", {
    timeout: refreshTimeout,
  });
  await expect(page.locator("#welcome-step")).toHaveAttribute(
    "data-step",
    String(step),
  );
  const brand =
    (await page.locator("html").getAttribute("lang")) === "ar"
      ? ar.App.brand
      : en.App.brand;
  await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName(
    brand,
  );
  await expect(page.locator("[data-mahamm-brand]:visible")).toHaveCount(1);
}

async function expectAccessible(page: Page, locale: "en" | "ar") {
  // Next streams translated metadata separately from preference refreshes.
  // Audit the settled document, including its exact title, without relaxing axe.
  await expect(page).toHaveTitle((locale === "ar" ? ar : en).App.name, {
    timeout: refreshTimeout,
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

async function expectSettings(page: Page, messages: typeof en) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    messages.Pages.settings.title,
  );
  await expect(
    page.getByRole("region", { name: messages.Settings.profile }),
  ).toBeVisible();
  const appearance = page.getByRole("region", {
    name: messages.Settings.appearance,
  });
  await expect(
    appearance.getByLabel(messages.Preferences.language),
  ).toBeVisible();
  await expect(
    appearance.getByLabel(messages.Preferences.appearance),
  ).toBeVisible();
  await expect(
    page.getByRole("switch", { name: messages.Settings.digestReminder }),
  ).toBeVisible();
}

async function captureReview(page: Page, folder: string, name: string) {
  if (process.env.UPDATE_SHELL_SNAPSHOTS !== "1") return;
  const directory = resolve(folder);
  await mkdir(directory, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({
    path: resolve(directory, name),
    fullPage: true,
    animations: "disabled",
  });
}

async function observePermissionRequests(page: Page) {
  await page.addInitScript(() => {
    let count = 0;
    Object.defineProperty(window, "__mahammPermissionRequests", {
      get: () => count,
    });
    if ("Notification" in window) {
      Object.defineProperty(Notification, "requestPermission", {
        configurable: true,
        value: async () => {
          count++;
          return "denied";
        },
      });
    }
  });
}

async function shellMutationState() {
  const [tasks, notifications, subscriptions, activities] = await Promise.all([
    database.task.findMany({
      orderBy: { id: "asc" },
      select: { id: true, updatedAt: true },
    }),
    database.notification.findMany({
      orderBy: { id: "asc" },
      select: { id: true, readAt: true, pushedAt: true, emailedAt: true },
    }),
    database.pushSubscription.count(),
    database.activity.count(),
  ]);
  return {
    tasks,
    notifications,
    subscriptions,
    activities,
    users: await userStates(),
  };
}

async function verifyShellControls(
  page: Page,
  width: number,
  locale: "en" | "ar",
) {
  const messages = locale === "ar" ? ar : en;
  const before = await shellMutationState();
  const writes: string[] = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (
      pathname.startsWith("/api/") &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method())
    )
      writes.push(pathname);
  });
  const search = page.getByRole("button", {
    name: messages.Shell.search,
    exact: true,
  });
  const searchBounds = await search.boundingBox();
  expect(searchBounds?.width).toBeGreaterThanOrEqual(44);
  expect(searchBounds?.height).toBeGreaterThanOrEqual(44);
  await search.focus();
  await page.keyboard.press("Enter");
  const searchDialog = page.getByRole("dialog", {
    name: messages.Search.title,
    exact: true,
  });
  await expect(searchDialog).toBeVisible();
  await expect(searchDialog).toHaveAccessibleDescription(
    messages.Search.description,
  );
  const input = searchDialog.getByRole("combobox", {
    name: messages.Search.input,
    exact: true,
  });
  await expect(input).toBeEditable();
  await expect(input).toBeFocused();
  await expect(
    searchDialog.getByRole("button", {
      name: messages.Search.shortcuts,
      exact: true,
    }),
  ).toBeVisible();
  await expectAccessible(page, locale);
  await page.keyboard.press("Escape");
  await expect(searchDialog).toBeHidden();
  await expect(search).toBeFocused();
  const navigation = page.getByRole("navigation", {
    name: messages.Shell.navigationLabel,
    exact: true,
  });
  await expect(navigation).toBeVisible();
  const links = navigation.locator('a:not([href^="/projects/"])');
  const destinations =
    width < 640
      ? ["/", "/inbox", "/calendar"]
      : ["/", "/inbox", "/calendar", "/projects", "/team"];
  await expect(links).toHaveCount(destinations.length);
  for (const [index, href] of destinations.entries())
    await expect(links.nth(index)).toHaveAttribute("href", href);
  await expect(links.first()).toHaveAccessibleName(messages.Shell.home);
  await expect(links.first()).toHaveAttribute("aria-current", "page");
  await expect(links.nth(2)).toHaveAccessibleName(messages.Shell.calendar);
  if (width < 640) {
    const slots = navigation.locator(
      ":scope > a, :scope > button, :scope > div:has(#phone-capture-trigger)",
    );
    await expect(slots).toHaveCount(5);
    await expect(slots.nth(2).locator("#phone-capture-trigger")).toBeVisible();
    await expect(slots.nth(3)).toHaveAttribute("href", "/calendar");
    await expect(page.locator("#phone-capture-trigger")).toBeEnabled();
    const more = page.getByRole("button", {
      name: messages.Shell.more,
      exact: true,
    });
    await more.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: messages.Shell.moreTitle,
      exact: true,
    });
    await expect(dialog).toBeVisible();
    for (const href of ["/projects", "/team", "/settings"])
      await expect(dialog.locator(`a[href="${href}"]`)).toBeVisible();
    await expect(
      dialog.locator('a[href="/overview"], a[href="/review"]'),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(more).toBeFocused();
  }
  if (width < 640) {
    const trigger = page.locator("#phone-capture-trigger");
    await expect(trigger).toBeVisible();
    const bounds = await trigger.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: messages.Capture.title,
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await expect(page.locator("#capture-input-phone")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  } else {
    const input = page.locator("#capture-input-desktop");
    await expect(input).toBeVisible();
    await expect(input).toBeEditable();
    const main = page.locator("#main-content");
    for (const [code, key] of [
      ["KeyN", "n"],
      ["KeyN", "ى"],
      ["Slash", "/"],
      ["Slash", "ظ"],
    ]) {
      await main.focus();
      await main.dispatchEvent("keydown", { code, key, bubbles: true });
      await expect(input).toBeFocused();
    }
  }
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(
    await page.evaluate(() =>
      Reflect.get(window, "__mahammPermissionRequests"),
    ),
  ).toBe(0);
  expect(await shellMutationState()).toEqual(before);
}

test.describe("J1 entry and role-aware shell through isolated sign-in", () => {
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    await seedDatabase(database);
  });
  test.beforeEach(async () => {
    original = await userStates();
  });
  test.afterEach(async () => {
    try {
      expect(
        (await userStates()).filter((user) => user.id !== SEED_IDS.users.ali),
      ).toEqual(original.filter((user) => user.id !== SEED_IDS.users.ali));
    } finally {
      const ali = original.find((user) => user.id === SEED_IDS.users.ali);
      if (ali) {
        await database.user.update({
          where: { id: ali.id },
          data: {
            locale: ali.locale,
            theme: ali.theme,
            role: ali.role,
            active: ali.active,
            onboardedAt: ali.onboardedAt,
            updatedAt: ali.updatedAt,
          },
        });
      }
    }
  });
  test.afterAll(async () => {
    await database.$disconnect();
  });

  for (const width of [375, 1440]) {
    for (const locale of ["en", "ar"] as const) {
      for (const theme of ["LIGHT", "DARK"] as const) {
        test(`${width}px / ${locale} / ${theme}: first sign-in completes the three-step Welcome once`, async ({
          page,
          context,
        }) => {
          const startLocale = locale === "en" ? "ar" : "en";
          await database.user.update({
            where: { id: SEED_IDS.users.ali },
            data: { onboardedAt: null, locale: startLocale, theme: "SYSTEM" },
          });
          await page.setViewportSize({ width, height: 1000 });
          await page.emulateMedia({
            colorScheme: theme === "LIGHT" ? "dark" : "light",
          });
          await context.addCookies([
            { name: "NEXT_LOCALE", value: locale, url: origin },
            { name: "MAHAMM_THEME", value: theme.toLowerCase(), url: origin },
          ]);
          await observePermissionRequests(page);
          const pageErrors: string[] = [];
          page.on("pageerror", (error) => pageErrors.push(error.message));
          await page.goto("/sign-in");
          await expect(page.locator("#preference-theme")).toHaveCount(0);
          await page.locator("#test-persona").selectOption("ali");
          await page.locator("#test-sign-in").click();
          await expectStep(page, 1);
          await expectAccessible(page, startLocale);
          // Existing profile preferences take precedence over stale device choices.
          await expect(page.locator("#preference-language")).toHaveValue(
            startLocale,
          );
          await page.locator("#preference-language").selectOption(locale);
          await expect(page.locator("html")).toHaveAttribute("lang", locale);
          await expect(page.locator("html")).toHaveAttribute(
            "dir",
            locale === "ar" ? "rtl" : "ltr",
          );
          await expect(page.locator("#preference-language")).toBeEnabled({
            timeout: refreshTimeout,
          });
          await page.locator("#welcome-continue").click();
          await expectStep(page, 2);
          await page.locator("#preference-theme").selectOption(theme);
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            theme.toLowerCase(),
          );
          await expect(page.locator("#preference-theme")).toBeEnabled({
            timeout: refreshTimeout,
          });
          await expect(page.locator("#welcome-step")).toHaveAttribute(
            "aria-busy",
            "false",
          );
          await expect(page.locator("#welcome-theme-preview")).toBeVisible();
          await captureReview(
            page,
            "design/.local/p0-07-entry",
            `welcome-${locale}-${theme.toLowerCase()}-${width < 640 ? "phone" : "desktop"}.png`,
          );
          await expectAccessible(page, locale);
          await page.locator("#welcome-back").click();
          await expectStep(page, 1);
          await expect(page.locator("#welcome-heading")).toBeFocused();
          await expect(page.locator("#preference-language")).toHaveValue(
            locale,
          );
          await page.locator("#welcome-continue").click();
          await expectStep(page, 2);
          await expect(page.locator("#preference-theme")).toHaveValue(theme);
          await page.locator("#welcome-continue").click();
          await expectStep(page, 3);
          const welcome = (locale === "ar" ? ar : en).Onboarding;
          await expect(page.locator("#welcome-heading")).toHaveText(
            welcome.firstTaskTitle,
          );
          await expect(
            page.getByText(welcome.firstTaskDescription, { exact: true }),
          ).toBeVisible();
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme-preference",
            theme,
          );
          expect(
            await page.evaluate(() =>
              Reflect.get(window, "__mahammPermissionRequests"),
            ),
          ).toBe(0);
          await expectAccessible(page, locale);
          const finish = page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === completionPath &&
              response.request().method() === "POST",
          );
          await page.locator("#welcome-continue").click();
          const completed = await finish;
          expect(completed.status()).toBe(200);
          expect(completed.request().postDataJSON()).toEqual({});
          await expect(page).toHaveURL(origin + "/");
          await expect(
            page.locator(
              "#account-menu-trigger:visible, #phone-account-menu-trigger:visible",
            ),
          ).toBeVisible();
          await expect(
            page.locator(
              width < 640 ? "#phone-capture-trigger" : "#capture-input-desktop",
            ),
          ).toBeFocused();
          const user = await database.user.findUniqueOrThrow({
            where: { id: SEED_IDS.users.ali },
            select: { onboardedAt: true, locale: true, theme: true },
          });
          expect(user.onboardedAt).toBeInstanceOf(Date);
          expect(user).toMatchObject({ locale, theme });
          await page.goto("/welcome");
          await expect(page).toHaveURL(origin + "/");
          await page.reload();
          await expect(page.locator("#welcome-step")).toHaveCount(0);
          await expect(page.locator("html")).toHaveAttribute("lang", locale);
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            theme.toLowerCase(),
          );
          expect(
            await page.evaluate(() =>
              Reflect.get(window, "__mahammPermissionRequests"),
            ),
          ).toBe(0);
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          expect(pageErrors).toEqual([]);
          await verifyShellControls(page, width, locale);
          await expectAccessible(page, locale);
          await captureReview(
            page,
            "design/review/phase-0",
            `my-day-${locale}-${theme.toLowerCase()}-${width < 640 ? "phone" : "desktop"}.png`,
          );
        });
      }
    }
  }

  test("Skip finishes using saved preferences and returning sign-in bypasses Welcome", async ({
    context,
    page,
  }) => {
    await database.user.update({
      where: { id: SEED_IDS.users.ali },
      data: { onboardedAt: null, locale: "ar", theme: "DARK" },
    });
    await signIn(context.request);
    await page.goto("/projects");
    await expectStep(page, 1);
    const finish = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === completionPath &&
        response.request().method() === "POST",
    );
    await page.locator("#welcome-skip").click();
    expect((await finish).status()).toBe(200);
    await expect(page).toHaveURL(origin + "/");
    const saved = await database.user.findUniqueOrThrow({
      where: { id: SEED_IDS.users.ali },
      select: { onboardedAt: true, locale: true, theme: true },
    });
    expect(saved).toMatchObject({ locale: "ar", theme: "DARK" });
    expect(saved.onboardedAt).toBeInstanceOf(Date);
    const writes: string[] = [];
    page.on("request", (request) => {
      const pathname = new URL(request.url()).pathname;
      if (
        pathname.startsWith("/api/") &&
        !["GET", "HEAD", "OPTIONS"].includes(request.method())
      )
        writes.push(pathname);
    });
    const offline = page
      .getByRole("status")
      .filter({ hasText: ar.Shell.offline });
    await expect(offline).toHaveCount(0);
    try {
      await context.setOffline(true);
      await expect(offline).toBeVisible();
      expect(writes).toEqual([]);
      expect(
        await database.user.findUniqueOrThrow({
          where: { id: SEED_IDS.users.ali },
          select: { onboardedAt: true, locale: true, theme: true },
        }),
      ).toEqual(saved);
    } finally {
      await context.setOffline(false);
    }
    await expect(offline).toHaveCount(0);
    expect(writes).toEqual([]);
    await page.goto("/sign-in");
    await expect(page).toHaveURL(origin + "/");
    await page
      .locator(
        "#account-menu-trigger:visible, #phone-account-menu-trigger:visible",
      )
      .click();
    await page.locator("#shell-sign-out").click();
    await expect(page).toHaveURL(origin + "/sign-in");
    const signedOut: unknown = await (
      await context.request.get("/api/auth/session")
    ).json();
    expect(
      Boolean(
        signedOut && typeof signedOut === "object" && "user" in signedOut,
      ),
    ).toBe(false);
    await page.locator("#test-persona").selectOption("ali");
    await page.locator("#test-sign-in").click();
    await expect(page).toHaveURL(origin + "/");
    await expect(page.locator("#welcome-step")).toHaveCount(0);
    expect(
      await database.user.findUniqueOrThrow({
        where: { id: SEED_IDS.users.ali },
        select: { onboardedAt: true, locale: true, theme: true },
      }),
    ).toEqual(saved);
  });

  test("incomplete users cannot bypass Welcome through app or role routes", async ({
    context,
    page,
  }) => {
    await database.user.update({
      where: { id: SEED_IDS.users.ali },
      data: { onboardedAt: null },
    });
    await signIn(context.request);
    for (const route of [
      ...appRoutes,
      "/overview",
      "/settings/admin",
      "/sign-in",
    ]) {
      await page.goto(route);
      await expectStep(page, 1);
      await expect(
        page.locator("#account-menu-trigger, #phone-account-menu-trigger"),
      ).toHaveCount(0);
    }
    expect(
      (
        await database.user.findUniqueOrThrow({
          where: { id: SEED_IDS.users.ali },
          select: { onboardedAt: true },
        })
      ).onboardedAt,
    ).toBeNull();
  });

  for (const locale of ["en", "ar"] as const) {
    test(`${locale}: shell uses the exact phone, tablet and desktop breakpoints and honest route states`, async ({
      context,
      page,
    }) => {
      const messages = locale === "ar" ? ar : en;
      await database.user.update({
        where: { id: SEED_IDS.users.ali },
        data: { locale },
      });
      await signIn(context.request);
      await page.goto("/");
      const sidebar = page.locator("aside").filter({
        has: page.getByRole("navigation", {
          name: messages.Shell.navigationLabel,
          exact: true,
          includeHidden: true,
        }),
      });
      const more = page.getByRole("button", {
        name: messages.Shell.more,
        exact: true,
      });
      const brand = page.locator("[data-mahamm-brand]:visible");
      for (const width of [375, 639, 640, 1023, 1024, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        await expect(brand).toHaveCount(1);
        await expect(brand).toHaveRole("img");
        await expect(brand).toHaveAccessibleName(messages.App.brand);
        if (width >= 640 && width < 1024)
          await expect(brand).toHaveAttribute("data-compact", "true");
        else await expect(brand).not.toHaveAttribute("data-compact", "true");
        if (width < 640) {
          await expect(sidebar).toBeHidden();
          await expect(more).toBeVisible();
          await expect(page.locator("#capture-input-desktop")).toBeHidden();
          await expect(page.locator("#phone-capture-trigger")).toBeVisible();
        } else {
          await expect(sidebar).toBeVisible();
          await expect(more).toBeHidden();
          await expect(page.locator("#capture-input-desktop")).toBeVisible();
          await expect(page.locator("#phone-capture-trigger")).toBeHidden();
          await expect(sidebar).toHaveCSS(
            "width",
            width < 1024 ? "64px" : "240px",
          );
          const bounds = await sidebar.boundingBox();
          if (!bounds)
            throw new Error("The visible sidebar has no layout bounds.");
          expect(Math.round(bounds.x)).toBe(
            locale === "ar" ? width - bounds.width : 0,
          );
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      }
      await page
        .getByRole("button", {
          name: messages.Shell.collapseSidebar,
          exact: true,
        })
        .click();
      await expect(sidebar).toHaveCSS("width", "64px");
      await expect(brand).toHaveCount(1);
      await expect(brand).toHaveAttribute("data-compact", "true");
      await expect(brand).toHaveCSS(
        "background-image",
        /\/icons\/icon-192\.png/,
      );
      await page
        .getByRole("button", {
          name: messages.Shell.expandSidebar,
          exact: true,
        })
        .click();
      await expect(sidebar).toHaveCSS("width", "240px");
      await expect(brand).toHaveCount(1);
      await expect(brand).not.toHaveAttribute("data-compact", "true");
      for (const [route, key] of [
        ["/", "myDay"],
        ["/inbox", "inbox"],
        ["/team", "team"],
        ["/projects", "projects"],
        ["/review", "review"],
        ["/settings", "settings"],
        ["/stats", "stats"],
      ] as const) {
        await page.goto(route);
        if (key === "myDay") {
          await expect(page.locator("[data-my-day]")).toBeVisible();
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          continue;
        }
        if (key === "inbox") {
          await expect(page.getByRole("heading", { level: 1 })).toHaveText(
            messages.Inbox.title,
          );
          await expect(
            page.getByRole("tab", { name: messages.Inbox.forMe, exact: true }),
          ).toHaveAttribute("aria-selected", "true");
          continue;
        }
        if (key === "team") {
          const team = page.locator("[data-team-directory]");
          await expect(team.getByRole("heading", { level: 1 })).toHaveText(
            messages.Team.title,
          );
          await expect(team.locator("[data-team-card]").first()).toBeVisible();
          continue;
        }
        if (key === "projects") {
          await expect(page.locator("#projects-heading")).toHaveText(
            messages.Projects.title,
          );
          await expect(
            page.getByRole("button", {
              name: messages.Projects.newProject,
              exact: true,
            }),
          ).toBeVisible();
          continue;
        }
        if (key === "review") {
          const review = page.getByRole("region", {
            name: messages.WeeklyReview.title,
            exact: true,
          });
          await expect(
            review.getByRole("heading", {
              name: messages.WeeklyReview.sections.done,
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            review.getByRole("link", {
              name: messages.WeeklyReview.present,
              exact: true,
            }),
          ).toBeVisible();
          continue;
        }
        if (key === "settings") {
          await expectSettings(page, messages);
          continue;
        }
        const stats = page.locator("[data-personal-stats]");
        await expect(stats.getByRole("heading", { level: 1 })).toHaveText(
          messages.PersonalStats.title,
        );
        await expect(
          stats.getByRole("heading", {
            name: messages.OverviewDashboard.charts.completionTitle,
            exact: true,
          }),
        ).toBeVisible();
      }
    });

    test(`${locale}: failed Welcome completion keeps saved choices and retries safely`, async ({
      context,
      page,
    }) => {
      const messages = locale === "ar" ? ar : en;
      await database.user.update({
        where: { id: SEED_IDS.users.ali },
        data: { onboardedAt: null, locale, theme: "DARK" },
      });
      await signIn(context.request);
      await page.goto("/welcome");
      const failures = [
        { status: 503, payload: { error: { code: "UNAVAILABLE" } } },
        { status: 200, payload: { onboardedAt: "1" } },
        { status: 200, payload: { onboardedAt: "2026-02-30T00:00:00.000Z" } },
      ];
      let attempt = 0;
      await page.route("**/api/me/onboarding", (route) => {
        const failure = failures[attempt++];
        if (!failure) return route.continue();
        return route.fulfill({
          status: failure.status,
          contentType: "application/json",
          body: JSON.stringify(failure.payload),
        });
      });
      const alert = page
        .getByRole("alert")
        .filter({ hasText: messages.Onboarding.errors.unavailable });
      for (const [index, failure] of failures.entries()) {
        const rejected = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === completionPath &&
            response.request().method() === "POST",
        );
        if (index === 0) await page.locator("#welcome-skip").click();
        else
          await alert
            .getByRole("button", {
              name: messages.Onboarding.retry,
              exact: true,
            })
            .click();
        expect((await rejected).status()).toBe(failure.status);
        await expect(alert).toBeVisible();
        await expectStep(page, 1);
        await expect(page.locator("#welcome-step")).toHaveAttribute(
          "aria-busy",
          "false",
        );
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          "dark",
        );
        await expect(page.locator("#preference-language")).toHaveValue(locale);
        expect(
          (
            await database.user.findUniqueOrThrow({
              where: { id: SEED_IDS.users.ali },
              select: { onboardedAt: true },
            })
          ).onboardedAt,
        ).toBeNull();
      }
      const completed = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === completionPath &&
          response.status() === 200,
      );
      await alert
        .getByRole("button", { name: messages.Onboarding.retry, exact: true })
        .click();
      await completed;
      await expect(page).toHaveURL(origin + "/");
      expect(
        await database.user.findUniqueOrThrow({
          where: { id: SEED_IDS.users.ali },
          select: { locale: true, theme: true },
        }),
      ).toEqual({ locale, theme: "DARK" });
    });
  }

  for (const [persona, role] of [
    ["ali", "MEMBER"],
    ["yousif", "MANAGER"],
    ["hassan", "EXECUTIVE"],
    ["mohamed", "ADMIN"],
  ] as const) {
    test(`${role}: role navigation and direct route access agree`, async ({
      context,
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await signIn(context.request, persona);
      // Compile and verify cold HTTP routes before opening a dev/HMR browser.
      for (const route of appRoutes) {
        const response = await context.request.get(route);
        expect(response.status()).toBe(200);
      }
      expect((await context.request.get("/overview")).status()).toBe(
        role === "MEMBER" ? 403 : 200,
      );
      expect((await context.request.get("/settings/admin")).status()).toBe(
        role === "ADMIN" ? 200 : 403,
      );
      for (const route of ["/tasks/not-a-real-task", "/team/not-a-real-person"])
        expect((await context.request.get(route)).status()).toBe(404);
      await page.goto("/settings");
      const messages =
        (await page.locator("html").getAttribute("lang")) === "ar" ? ar : en;
      await expectSettings(page, messages);
      // Exercise the hydrated Settings shell before changing its authorization state.
      const account = page.locator("#account-menu-trigger");
      await account.click();
      await expect(page.locator("#preference-language")).toBeEnabled({
        timeout: refreshTimeout,
      });
      await page.keyboard.press("Escape");
      await expect(account).toBeFocused();
      if (role === "ADMIN")
        await expect(page.locator('a[href="/settings/admin"]')).toBeVisible();
      else
        await expect(page.locator('a[href="/settings/admin"]')).toHaveCount(0);
      await page.goto("/");
      const overviewLink = page.locator('main a[href="/overview"]');
      if (role === "MEMBER") await expect(overviewLink).toHaveCount(0);
      else await expect(overviewLink).toBeVisible();
      if (role === "MEMBER") {
        // Existing cookies must not preserve a role after an administrator changes it.
        await database.user.update({
          where: { id: SEED_IDS.users.ali },
          data: { role: "MANAGER" },
        });
        expect((await context.request.get("/overview")).status()).toBe(200);
        await page.goto("/");
        await expect(overviewLink).toBeVisible();
        await database.user.update({
          where: { id: SEED_IDS.users.ali },
          data: { role: "MEMBER" },
        });
        expect((await context.request.get("/overview")).status()).toBe(403);
        await page.reload();
        await expect(overviewLink).toHaveCount(0);
      }
    });
  }

  test("onboarding endpoint rejects forged writes and completes self idempotently", async ({
    request,
  }) => {
    const unauthenticated = await request.post(completionPath, {
      headers: { Origin: origin },
      data: {},
    });
    expect(unauthenticated.status()).toBe(401);
    await database.user.update({
      where: { id: SEED_IDS.users.ali },
      data: { onboardedAt: null },
    });
    await signIn(request);
    const before = await userStates();
    const forbiddenHeaders: Record<string, string>[] = [
      {},
      { Origin: "https://untrusted.example" },
      { Origin: origin, "Sec-Fetch-Site": "cross-site" },
    ];
    for (const headers of forbiddenHeaders) {
      expect(
        (await request.post(completionPath, { headers, data: {} })).status(),
      ).toBe(403);
    }
    for (const data of [
      { userId: SEED_IDS.users.sara },
      { role: "ADMIN" },
      { onboardedAt: "2026-10-28T07:00:00.000Z" },
      { locale: "ar" },
    ]) {
      expect(
        (
          await request.post(completionPath, {
            headers: { Origin: origin },
            data,
          })
        ).status(),
      ).toBe(400);
    }
    expect(
      (
        await request.post(completionPath, {
          headers: { Origin: origin, "Content-Type": "application/json" },
          data: "{",
        })
      ).status(),
    ).toBe(400);
    expect(
      (
        await request.post(completionPath, {
          headers: { Origin: origin, "Content-Type": "text/plain" },
          data: "{}",
        })
      ).status(),
    ).toBe(415);
    expect(
      (
        await request.post(completionPath, {
          headers: { Origin: origin },
          data: { padding: "x".repeat(1_100) },
        })
      ).status(),
    ).toBe(413);
    expect(await userStates()).toEqual(before);
    const completed = await request.post(completionPath, {
      headers: { Origin: origin },
      data: {},
    });
    expect(completed.status()).toBe(200);
    expect(completed.headers()["cache-control"]).toBe("no-store");
    const result: unknown = await completed.json();
    expect(result).toMatchObject({ onboardedAt: expect.any(String) });
    const saved = await userStates();
    expect(
      saved.find((user) => user.id === SEED_IDS.users.ali)?.onboardedAt,
    ).toBeInstanceOf(Date);
    expect(
      (
        await request.post(completionPath, {
          headers: { Origin: origin },
          data: {},
        })
      ).status(),
    ).toBe(200);
    expect(await userStates()).toEqual(saved);
  });
});
