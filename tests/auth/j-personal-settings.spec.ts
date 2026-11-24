import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import { personalSettingsActorHeader } from "../../src/lib/personal-settings";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P1-12 personal Settings");
const preferencesRoute = "**/api/me/preferences";
const settingsPath = "/settings";
const adminPath = `${settingsPath}/admin`;
const deliveryRoute = "**/api/me/settings";
const supportEmail = "pilot-fixture+feedback@raedat.online";
const reportHref = (subject: string) =>
  `mailto:pilot-fixture%2Bfeedback@raedat.online?subject=${encodeURIComponent(subject)}`;
const scheduledHours = {
  digestTime: "08:45",
  quietStart: "20:30",
  quietEnd: "07:15",
};
const originalHours = {
  digestTime: "07:30",
  quietStart: "19:00",
  quietEnd: "07:00",
};
const editableSettings = {
  locale: true,
  theme: true,
  digestEnabled: true,
  digestTime: true,
  quietStart: true,
  quietEnd: true,
  updatedAt: true,
} as const;

function expectLayout(
  page: Page,
  locale: "en" | "ar",
  theme: "LIGHT" | "DARK",
) {
  const html = page.locator("html");
  return Promise.all([
    expect(html).toHaveAttribute("lang", locale),
    expect(html).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr"),
    expect(html).toHaveAttribute("data-theme", theme.toLowerCase()),
  ]);
}

async function changeAppearance(
  page: Page,
  control: Locator,
  value: string,
  assertApplied: () => Promise<unknown>,
) {
  const release = Promise.withResolvers<void>();
  const holdPreference = async (route: Route) => {
    await release.promise;
    await route.continue();
  };
  await page.route(preferencesRoute, holdPreference);
  try {
    await expect(control).toBeEnabled();
    const [saved] = await Promise.all([
      page.waitForResponse(preferencesRoute, { timeout: 20_000 }),
      (async () => {
        try {
          await control.focus();
          await control.selectOption(value);
          await assertApplied();
          await expect(control).toBeDisabled();
        } finally {
          release.resolve();
        }
      })(),
    ]);
    expect(saved.status()).toBe(200);
  } finally {
    release.resolve();
    await page.unroute(preferencesRoute, holdPreference);
  }
  await expect(control).toBeEnabled({ timeout: 20_000 });
  await expect(control).toBeFocused();
}

async function saveDelivery(page: Page, button: Locator, actorId: string) {
  await expect(button).toBeEnabled();
  await button.focus();
  const [response] = await Promise.all([
    page.waitForResponse(deliveryRoute, { timeout: 15_000 }),
    page.keyboard.press("Enter"),
  ]);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.request().method()).toBe("PATCH");
  expect(response.request().headers()[personalSettingsActorHeader]).toBe(
    actorId,
  );
}

test.describe("P1-12 personal Settings", () => {
  test.beforeAll(async () => {
    await seedDatabase(database);
  });

  test.afterAll(async () => {
    await database.$disconnect();
  });

  for (const variant of [
    {
      initialLocale: "en",
      nextLocale: "ar",
      initialTheme: "LIGHT",
      nextTheme: "DARK",
      width: 1440,
      height: 1000,
      persona: "ali",
    },
    {
      initialLocale: "ar",
      nextLocale: "en",
      initialTheme: "DARK",
      nextTheme: "LIGHT",
      width: 375,
      height: 844,
      persona: "huda",
    },
  ] as const) {
    const {
      initialLocale,
      nextLocale,
      initialTheme,
      nextTheme,
      width,
      height,
      persona,
    } = variant;

    test(`${initialLocale}/${width}: appearance updates immediately and reminder hours persist`, async ({
      page,
    }) => {
      const where = { id: SEED_IDS.users[persona] };
      const admin = { id: SEED_IDS.users.mohamed };
      const startCopy = initialLocale === "ar" ? ar : en;
      const nextCopy = nextLocale === "ar" ? ar : en;
      const { nameEn, nameAr, department, ...original } =
        await database.user.findUniqueOrThrow({
          where,
          select: {
            ...editableSettings,
            nameEn: true,
            nameAr: true,
            department: { select: { nameEn: true, nameAr: true } },
          },
        });

      const originalAdmin = await database.user.findUniqueOrThrow({
        where: admin,
        select: { email: true, updatedAt: true },
      });
      try {
        await database.user.update({
          where: admin,
          data: { email: supportEmail },
        });
        await database.user.update({
          where,
          data: {
            locale: initialLocale,
            theme: initialTheme,
            digestEnabled: true,
            ...originalHours,
          },
        });
        await signInTaskPersona(page.request, persona);
        await page.setViewportSize({ width, height });
        await page.setExtraHTTPHeaders({
          "x-mahamm-test-now": SEED_REFERENCE_ISO,
        });
        const rendered = await page.goto(settingsPath, {
          waitUntil: "domcontentloaded",
        });
        expect(rendered?.status()).toBe(200);

        const main = page.getByRole("main");
        await expectLayout(page, initialLocale, initialTheme);
        await expect(main.getByRole("heading", { level: 1 })).toHaveText(
          startCopy.Pages.settings.title,
        );
        const report = main.getByRole("link", {
          name: startCopy.Settings.reportProblem,
          exact: true,
        });
        await expect(report).toHaveAttribute(
          "href",
          reportHref(startCopy.Settings.problemSubject),
        );
        await report.focus();
        await expect(report).toBeFocused();
        expect((await report.boundingBox())?.height).toBeGreaterThanOrEqual(44);
        for (const name of [
          startCopy.Settings.profile,
          startCopy.Settings.appearance,
          startCopy.Settings.notifications,
        ]) {
          await expect(
            main.getByRole("heading", { name, exact: true }),
          ).toBeVisible();
        }
        const profileName =
          initialLocale === "ar" ? (nameAr ?? nameEn) : nameEn;
        const departmentName =
          initialLocale === "ar" ? department?.nameAr : department?.nameEn;
        if (!departmentName)
          throw new Error(
            "The Settings browser persona requires a seeded department.",
          );
        await expect(
          main.getByText(profileName, { exact: true }),
        ).toBeVisible();
        await expect(
          main.getByText(departmentName, { exact: true }),
        ).toBeVisible();
        await expect(
          main.getByRole("link", {
            name: startCopy.Pages.admin.title,
            exact: true,
          }),
        ).toHaveCount(0);

        const originalDocument = await page.evaluate(
          () => performance.timeOrigin,
        );
        const language = main.locator("#settings-preference-language");
        const theme = main.locator("#settings-preference-theme");
        await changeAppearance(page, language, nextLocale, () =>
          expectLayout(page, nextLocale, initialTheme),
        );
        await changeAppearance(page, theme, nextTheme, () =>
          expectLayout(page, nextLocale, nextTheme),
        );
        await expect(language).toHaveAccessibleName(
          nextCopy.Preferences.language,
        );
        await expect(theme).toHaveAccessibleName(
          nextCopy.Preferences.appearance,
        );
        await expect(
          main.getByRole("link", {
            name: nextCopy.Settings.reportProblem,
            exact: true,
          }),
        ).toHaveAttribute("href", reportHref(nextCopy.Settings.problemSubject));
        expect(await page.evaluate(() => performance.timeOrigin)).toBe(
          originalDocument,
        );

        const delivery = main.getByRole("form", {
          name: nextCopy.Settings.notifications,
          exact: true,
        });
        const digestReminder = delivery.getByRole("switch", {
          name: nextCopy.Settings.digestReminder,
          exact: true,
        });
        const digestTime = delivery.getByLabel(nextCopy.Settings.digestTime, {
          exact: true,
        });
        const quietStart = delivery.getByLabel(nextCopy.Settings.quietStart, {
          exact: true,
        });
        const quietEnd = delivery.getByLabel(nextCopy.Settings.quietEnd, {
          exact: true,
        });
        const save = delivery.getByRole("button", {
          name: nextCopy.Settings.saveNotifications,
          exact: true,
        });
        await expect(digestReminder).toBeChecked();
        await expect(digestTime).toHaveValue(originalHours.digestTime);
        await expect(quietStart).toHaveValue(originalHours.quietStart);
        await expect(quietEnd).toHaveValue(originalHours.quietEnd);
        await digestTime.fill(scheduledHours.digestTime);
        await quietStart.fill(scheduledHours.quietStart);
        await quietEnd.fill(scheduledHours.quietEnd);
        await saveDelivery(page, save, where.id);
        await expect(delivery.getByRole("status")).toHaveText(
          nextCopy.Settings.saved,
        );
        expect(await page.evaluate(() => performance.timeOrigin)).toBe(
          originalDocument,
        );
        expect(
          await database.user.findUniqueOrThrow({
            where,
            select: editableSettings,
          }),
        ).toMatchObject({
          locale: nextLocale,
          theme: nextTheme,
          digestEnabled: true,
          ...scheduledHours,
        });

        await page.reload({ waitUntil: "domcontentloaded" });
        await expectLayout(page, nextLocale, nextTheme);
        await expect(digestTime).toHaveValue(scheduledHours.digestTime);
        await expect(quietStart).toHaveValue(scheduledHours.quietStart);
        await expect(quietEnd).toHaveValue(scheduledHours.quietEnd);
        await expect(language).toBeEnabled();
        await expect(digestReminder).toBeEnabled();
        await digestReminder.focus();
        await page.keyboard.press("Space");
        await expect(digestReminder).not.toBeChecked();
        await expect(digestTime).toBeHidden();
        await saveDelivery(page, save, where.id);
        await expect(delivery.getByRole("status")).toHaveText(
          nextCopy.Settings.saved,
        );

        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(digestReminder).not.toBeChecked();
        await expect(digestTime).toBeHidden();
        await expect(quietStart).toHaveValue(scheduledHours.quietStart);
        await expect(quietEnd).toHaveValue(scheduledHours.quietEnd);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        const { violations } = await new AxeBuilder({ page })
          .include("main")
          .analyze();
        expect(
          violations.filter(
            ({ impact }) => impact === "serious" || impact === "critical",
          ),
        ).toEqual([]);

        const denied = await page.goto(adminPath, {
          waitUntil: "domcontentloaded",
        });
        expect(denied?.status()).toBe(403);
        await expect(
          main.getByRole("heading", { name: nextCopy.Pages.forbiddenTitle }),
        ).toBeVisible();
        await expect(
          main.getByText(nextCopy.Pages.forbiddenDescription),
        ).toBeVisible();
        const back = main.getByRole("link", {
          name: nextCopy.Pages.back,
          exact: true,
        });
        await back.focus();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(new URL("/", fixtureOrigin).href, {
          timeout: 20_000,
        });
        await expect(
          main.getByRole("button", {
            name: nextCopy.DailyDigest.title,
            exact: true,
          }),
        ).toBeVisible();
      } finally {
        await Promise.all([
          database.user.update({ where, data: original }),
          database.user.update({ where: admin, data: originalAdmin }),
        ]);
      }
    });
  }
});
