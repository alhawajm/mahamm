import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import {
  notificationFeedSchema,
  notificationUnreadSchema,
} from "../../src/lib/notifications";
import { reminderDetailsHeader } from "../../src/lib/reminders";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  weeklySummaryActorHeader,
  weeklySummaryHeader,
  weeklySummaryHref,
  weeklySummaryNotificationPrefix,
  weeklySummaryNotificationType,
  weeklySummaryPath,
  weeklySummarySchema,
} from "../../src/lib/weekly-summary";
import { captureWeeklySummary } from "../../src/server/services/weekly-summary";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P3-04 weekly summary");
const fixture = `p304-${randomUUID()}`;
const managerId = SEED_IDS.users.yousif;
const week = "2026-11-01";
const weekDate = calendarDateToStorage(week);
const publishedAt = new Date(`${week}T09:00:00.000Z`);
const createdAt = new Date("2026-10-18T07:00:00.000Z");
const projectName = "Community workshop · ورشة العمل";
const privateTitle = "Private weekly summary fixture";
const noticeId = `${fixture}-notice`;
const reportPath = weeklySummaryHref(week);
const apiPath = `/api${reportPath}`;
const feedPath = "/api/notifications";
const oldTrayHeaders = { [reminderDetailsHeader]: "2" };
const trayHeaders = { ...oldTrayHeaders, [weeklySummaryHeader]: "1" };
const copy = { en, ar };
type Locale = keyof typeof copy;
type Persona = "yousif" | "noor";

test.beforeAll(async () => {
  test.setTimeout(90_000);
  await seedDatabase(database);
  await database.$transaction(async (transaction) => {
    const project = await transaction.project.create({
      data: {
        id: fixture,
        name: projectName,
        type: "EVENT",
        eventDate: calendarDateToStorage("2026-11-19"),
        ownerId: managerId,
        createdAt,
      },
    });
    const owned = {
      ownerId: managerId,
      creatorId: managerId,
      requesterId: managerId,
      projectId: project.id,
      dueDate: calendarDateToStorage("2026-10-29"),
      createdAt,
      lastActivityAt: createdAt,
      acceptance: "ACCEPTED",
    } as const;
    await transaction.task.createMany({
      data: [
        {
          ...owned,
          id: `${fixture}-done`,
          title: "Confirm workshop date",
          status: "DONE",
          completedAt: new Date("2026-10-28T07:00:00.000Z"),
        },
        {
          ...owned,
          id: `${fixture}-private`,
          title: privateTitle,
          status: "IN_PROGRESS",
          isPrivate: true,
          isBlocked: true,
          blockedSince: createdAt,
        },
      ],
    });
    const snapshot = await captureWeeklySummary(
      transaction,
      week,
      publishedAt,
      publishedAt,
    );
    await transaction.weeklySummary.create({
      data: { weekStart: weekDate, publishedAt, snapshot },
    });
    await transaction.notification.create({
      data: {
        id: noticeId,
        userId: managerId,
        type: weeklySummaryNotificationType,
        dedupeKey: `${weeklySummaryNotificationPrefix}${managerId}:${week}`,
        createdAt: publishedAt,
        data: { weekStart: week },
      },
    });
  });
});

test.afterAll(async () => {
  await database.$transaction([
    database.notification.deleteMany({ where: { id: noticeId } }),
    database.weeklySummary.deleteMany({
      where: { weekStart: weekDate, publishedAt },
    }),
    database.task.deleteMany({ where: { id: { startsWith: `${fixture}-` } } }),
    database.project.deleteMany({ where: { id: fixture } }),
  ]);
  await database.$disconnect();
});

async function withPersona(
  browser: Browser,
  persona: Persona,
  locale: Locale,
  exercise: (page: Page) => Promise<void>,
) {
  const id = SEED_IDS.users[persona];
  const phone = locale === "ar";
  const original = await database.user.findUniqueOrThrow({
    where: { id },
    select: { locale: true, theme: true, role: true, updatedAt: true },
  });
  const context = await browser.newContext({
    baseURL: fixtureOrigin,
    viewport: phone
      ? { width: 375, height: 844 }
      : { width: 1440, height: 1000 },
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: "reduce",
    extraHTTPHeaders: { "x-mahamm-test-now": publishedAt.toISOString() },
  });
  try {
    await database.user.update({
      where: { id },
      data: { locale, theme: phone ? "DARK" : "LIGHT" },
    });
    await signInTaskPersona(context.request, persona);
    const page = await context.newPage();
    await page.clock.setFixedTime(publishedAt);
    await exercise(page);
  } finally {
    await context.close();
    await database.user.update({ where: { id }, data: original });
  }
}

function openControl(locator: Locator, locale: Locale) {
  return locale === "ar" ? locator.tap() : locator.press("Enter");
}

const notificationBell = (page: Page) =>
  page.locator("[data-notifications-trigger]");
const reportHeading = (page: Page) => page.locator("#weekly-summary-title");

async function verifyReport(page: Page, locale: Locale) {
  const t = copy[locale].WeeklySummary;
  const report = page.locator("[data-weekly-summary]");
  await expect(reportHeading(page)).toBeFocused();
  await expect(report.locator("[data-weekly-summary-metric]")).toHaveCount(4);
  await expect(report.getByText(privateTitle)).toHaveCount(0);

  const event = report.getByRole("region", { name: t.sections.events });
  const highlight = report.getByRole("region", { name: t.sections.highlights });
  for (const section of [event, highlight]) {
    await expect(
      section.getByRole("link", { name: projectName }),
    ).toHaveAttribute("href", `/projects/${fixture}`);
  }
  await expect(
    event
      .getByRole("listitem")
      .filter({ hasText: projectName })
      .getByRole("progressbar", { name: copy[locale].Projects.progressLabel }),
  ).toHaveAttribute("value", "100");
  const metricLabels = [
    t.metrics.done,
    t.metrics.onTime,
    t.metrics.late,
    t.metrics.blocked,
  ]
    .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  await expect(report).toMatchAriaSnapshot(`
    - article ${JSON.stringify(t.title)}:
      - heading ${JSON.stringify(t.title)} [level=1]
      - link ${JSON.stringify(t.openOverview)}
      - text: /${metricLabels}/
      - region ${JSON.stringify(t.sections.attention)}
      - region ${JSON.stringify(t.sections.decisions)}
      - region ${JSON.stringify(t.sections.events)}
      - region ${JSON.stringify(t.sections.highlights)}
  `);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(locale === "ar" ? 375 : 1440);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: Overview and the tray open the rendered weekly summary`, async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const messages = copy[locale];
    await database.notification.update({
      where: { id: noticeId },
      data: { readAt: null },
    });
    await withPersona(browser, "yousif", locale, async (page) => {
      expect(
        (
          await page.goto("/overview", { waitUntil: "domcontentloaded" })
        )?.status(),
      ).toBe(200);
      const html = page.locator("html");
      await expect(html).toHaveAttribute("lang", locale);
      await expect(html).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      await expect(html).toHaveAttribute(
        "data-theme",
        locale === "ar" ? "dark" : "light",
      );
      const secondary = page.getByRole("link", {
        name: messages.WeeklySummary.title,
        exact: true,
      });
      await expect(secondary).toHaveAttribute("href", weeklySummaryPath, {
        timeout: 60_000,
      });
      const [loaded] = await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === `/api${weeklySummaryPath}`,
          { timeout: 60_000 },
        ),
        page.waitForURL(weeklySummaryPath, { timeout: 60_000 }),
        openControl(secondary, locale),
      ]);
      expect(loaded.status()).toBe(200);
      await verifyReport(page, locale);

      await openControl(notificationBell(page), locale);
      const tray = page.getByRole("dialog", {
        name: messages.Notifications.title,
      });
      const notice = tray.locator('[data-notification-kind="weeklySummary"]');
      await expect(notice).toHaveAttribute("href", reportPath, {
        timeout: 45_000,
      });
      await expect(notice).toHaveAttribute("data-unread", "true");
      await expect(notice).toContainText(
        messages.Notifications.weeklySummaryReady,
      );
      await expect(notice).not.toContainText(projectName);
      const savedRead = page.waitForResponse(
        (response) =>
          response.request().method() === "PATCH" &&
          new URL(response.url()).pathname === feedPath,
      );
      await Promise.all([
        page.waitForURL(reportPath, { timeout: 45_000 }),
        openControl(notice, locale),
      ]);
      await expect(reportHeading(page)).toBeFocused();
      await expect(tray).toHaveCount(0);
      const patched = await savedRead;
      expect(patched.status()).toBe(200);
      expect(patched.request().headers()[weeklySummaryHeader]).toBe("1");
      expect(
        (
          await database.notification.findUniqueOrThrow({
            where: { id: noticeId },
          })
        ).readAt,
      ).toEqual(publishedAt);
    });
  });
}

test("weekly summary APIs scope reports and tray entries to the current role and client", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const visitor = await browser.newContext({ baseURL: fixtureOrigin });
  try {
    const result = await visitor.request.get(reportPath, { maxRedirects: 0 });
    expect(result.status()).toBe(307);
    expect(new URL(result.headers().location, fixtureOrigin).pathname).toBe(
      "/sign-in",
    );
    expect(
      (
        await visitor.request.get(apiPath, {
          headers: { [weeklySummaryActorHeader]: managerId },
        })
      ).status(),
    ).toBe(401);
  } finally {
    await visitor.close();
  }

  await withPersona(browser, "noor", "en", async (page) => {
    const response = await page.request.get(apiPath, {
      headers: { [weeklySummaryActorHeader]: SEED_IDS.users.noor },
    });
    expect(response.status()).toBe(403);
    expect((await page.goto(reportPath))?.status()).toBe(403);
  });

  await withPersona(browser, "yousif", "en", async ({ request }) => {
    async function trayItems(headers: Record<string, string>) {
      const response = await request.get(feedPath, { headers });
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("no-store");
      const body = notificationFeedSchema.parse(await response.json());
      return [...body.groups.today, ...body.groups.earlier];
    }
    async function unreadCount(headers: Record<string, string>) {
      const response = await request.get(`${feedPath}/unread`, { headers });
      expect(response.status()).toBe(200);
      return notificationUnreadSchema.parse(await response.json()).unreadCount;
    }
    const headers = { [weeklySummaryActorHeader]: managerId };
    const response = await request.get(apiPath, { headers });
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    const result = weeklySummarySchema.parse(await response.json());
    expect(result.actorId).toBe(managerId);
    expect(result.report?.weekStart).toBe(week);
    expect(JSON.stringify(result)).not.toContain(privateTitle);

    await database.notification.update({
      where: { id: noticeId },
      data: { readAt: null },
    });
    expect(await trayItems(oldTrayHeaders)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: noticeId })]),
    );
    expect(await unreadCount(trayHeaders)).toBe(
      (await unreadCount(oldTrayHeaders)) + 1,
    );
    expect(await trayItems(trayHeaders)).toContainEqual({
      id: noticeId,
      createdAt: publishedAt.toISOString(),
      readAt: null,
      kind: "weeklySummary",
      weekStart: week,
      href: reportPath,
    });

    await database.user.update({
      where: { id: managerId },
      data: { role: "MEMBER" },
    });
    expect((await request.get(apiPath, { headers })).status()).toBe(403);
    expect(await trayItems(trayHeaders)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: noticeId })]),
    );
    expect(await unreadCount(trayHeaders)).toBe(
      await unreadCount(oldTrayHeaders),
    );
  });
});
