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
import type { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  myRequestsActorHeader,
  myRequestsPath,
  myRequestsSchema,
} from "../../src/lib/my-requests";
import { overviewTileDataSchema } from "../../src/lib/overview-dashboard";
import type { PushNoticePayload } from "../../src/lib/push-notice";
import { taskDtoSchema } from "../../src/lib/tasks";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  weeklySummaryHref,
  weeklySummaryNotificationPrefix,
  weeklySummaryNotificationType,
} from "../../src/lib/weekly-summary";
import { deliverHeldPush } from "../../src/server/jobs/held-push";
import { readJobSchedule } from "../../src/server/jobs/schedule";
import { createTaskPushDelivery } from "../../src/server/notify/task-push-delivery";
import { captureWeeklySummary } from "../../src/server/services/weekly-summary";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("J9 Chairman phone");
const { hassan, sara, yousif } = SEED_IDS.users;
const week = "2026-11-08";
const weekStart = calendarDateToStorage(week);
const publishedAt = new Date(`${week}T09:00:00.000Z`);
const createdAt = new Date("2026-10-28T07:00:00.000Z");
const requestsApi = "/api/my-day/requests";
const reportPath = weeklySummaryHref(week);
const copy = { en, ar };
type Locale = keyof typeof copy;
type Persona = "hassan" | "sara";

test.beforeAll(async () => {
  await seedDatabase(database);
});
test.afterAll(async () => {
  await database.$disconnect();
});

async function withPhone(
  browser: Browser,
  locale: Locale,
  persona: Persona,
  run: (page: Page) => Promise<void>,
) {
  const id = SEED_IDS.users[persona];
  const original = await database.user.findUniqueOrThrow({
    where: { id },
    select: { locale: true, theme: true, updatedAt: true },
  });
  const context = await browser.newContext({
    baseURL: fixtureOrigin,
    viewport: { width: 375, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
    extraHTTPHeaders: { "x-mahamm-test-now": publishedAt.toISOString() },
  });
  try {
    await database.user.update({
      where: { id },
      data: { locale, theme: locale === "ar" ? "DARK" : "LIGHT" },
    });
    await signInTaskPersona(context.request, persona);
    const page = await context.newPage();
    await page.clock.setFixedTime(publishedAt);
    await run(page);
  } finally {
    await context.close();
    await database.user.update({ where: { id }, data: original });
  }
}

function tapLink(page: Page, locator: Locator, path: string) {
  return Promise.all([
    page.waitForURL(new URL(path, fixtureOrigin).href, {
      waitUntil: "commit",
      timeout: 45_000,
    }),
    locator.tap(),
  ]);
}

async function openTray(page: Page, locale: Locale) {
  await page.locator("[data-notifications-trigger]").tap();
  return page.getByRole("dialog", { name: copy[locale].Notifications.title });
}

function readDashboard(page: Page, tile: "late" | null = null) {
  return page.waitForResponse(
    (response) => {
      const url = new URL(response.url());
      return (
        url.pathname === "/api/overview/dashboard" &&
        url.searchParams.get("tile") === tile
      );
    },
    { timeout: 45_000 },
  );
}

function makeTask(
  prefix: string,
  name: string,
  date: string | null,
  fields: Partial<Prisma.TaskCreateManyInput> = {},
): Prisma.TaskCreateManyInput & { id: string } {
  return {
    id: `${prefix}-${name.toLowerCase().replaceAll(" ", "-")}`,
    title: `${prefix} ${name}`,
    ownerId: sara,
    requesterId: hassan,
    creatorId: sara,
    dueDate: date ? calendarDateToStorage(date) : null,
    createdAt,
    lastActivityAt: createdAt,
    acceptance: "ACCEPTED",
    ...fields,
  };
}

async function captureFromSara(
  browser: Browser,
  locale: Locale,
  title: string,
) {
  let id = "";
  await withPhone(browser, locale, "sara", async (page) => {
    expect(
      (await page.goto("/", { waitUntil: "domcontentloaded" }))?.status(),
    ).toBe(200);
    await page.locator("#phone-capture-trigger").tap();
    await page.locator("#capture-input-phone").fill(title);
    await page.locator("#capture-details-phone summary").tap();
    await page.locator("#capture-requester-phone").tap();
    await page
      .getByRole("option", {
        name: locale === "ar" ? "حسن" : "Hassan",
        exact: true,
      })
      .tap();
    const [saved] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/tasks" &&
          response.request().method() === "POST",
        { timeout: 45_000 },
      ),
      page.locator("#capture-add-phone").tap(),
    ]);
    expect(saved.status()).toBe(201);
    const task = taskDtoSchema.parse(await saved.json());
    id = task.id;
    expect(task).toMatchObject({
      title,
      ownerId: sara,
      requesterId: hassan,
      acceptance: "ACCEPTED",
      dueDate: "2026-11-12",
    });
    expect(
      (
        await page.request.get(requestsApi, {
          headers: { [myRequestsActorHeader]: hassan },
        })
      ).status(),
    ).toBe(403);
  });
  return database.task.findUniqueOrThrow({ where: { id } });
}

async function deliverFixtureReceipt(
  task: { id: string; title: string; dueDate: Date | null },
  endpoint: string,
  locale: Locale,
) {
  const receipt = await database.notification.findFirstOrThrow({
    where: { taskId: task.id, userId: hassan, type: "VERBAL_REQUEST_RECEIPT" },
  });
  expect(receipt).toMatchObject({ actorId: sara, pushHeldAt: publishedAt });
  const notification = new Proxy(database.notification, {
    get(delegate, property, receiver) {
      if (property === "findMany") {
        return (args: Prisma.NotificationFindManyArgs) =>
          delegate.findMany({
            ...args,
            where: { AND: [args.where ?? {}, { id: receipt.id }] },
          });
      }
      return Reflect.get(delegate, property, receiver);
    },
  });
  const payloads: PushNoticePayload[] = [];
  const transport = createTaskPushDelivery(
    database,
    async (device, payload) => {
      expect(device.endpoint).toBe(endpoint);
      payloads.push(JSON.parse(payload) as PushNoticePayload);
      return "accepted";
    },
    publishedAt,
    null,
  );
  const schedule = await readJobSchedule(database, fixedClock(publishedAt));
  const result = await deliverHeldPush(
    {
      $transaction: database.$transaction.bind(database),
      jobRun: database.jobRun,
      notification,
    },
    { ...schedule, transport },
  );
  expect(result).toMatchObject({ delivered: 1, failed: 0 });
  expect(payloads).toEqual([
    expect.objectContaining({
      lang: locale,
      recipientId: hassan,
      title: copy[locale].PushDelivery.events.VERBAL_REQUEST_RECEIPT,
      href: `/tasks/${task.id}`,
    }),
  ]);
  const expectedDue = calendarDateToStorage("2026-11-12");
  expect(task.dueDate).toEqual(expectedDue);
  const formattedDue = new Intl.DateTimeFormat(
    locale === "ar" ? "ar-BH" : "en-GB",
    {
      calendar: "gregory",
      numberingSystem: "latn",
      timeZone: "Asia/Bahrain",
      weekday: "short",
      month: "short",
      day: "numeric",
    },
  ).format(expectedDue);
  expect(payloads[0].body).toContain(task.title);
  expect(payloads[0].body).toContain(locale === "ar" ? "سارة" : "Sara");
  expect(payloads[0].body).toContain(formattedDue);
}

async function cleanFixtures(
  prefix: string,
  noticeId: string,
  endpoint: string,
  ownsReport: boolean,
) {
  const tasks = await database.task.findMany({
    where: {
      OR: [{ id: { startsWith: prefix } }, { title: { startsWith: prefix } }],
    },
    select: { id: true },
  });
  const taskIds = tasks.map(({ id }) => id);
  const notices = await database.notification.findMany({
    where: { OR: [{ id: noticeId }, { taskId: { in: taskIds } }] },
    select: { id: true },
  });
  const noticeIds = notices.map(({ id }) => id);
  await database.$transaction([
    database.jobRun.deleteMany({
      where: {
        runKey: {
          in: noticeIds.flatMap((id) => [`heldPush:${id}`, `pushRate:${id}`]),
        },
      },
    }),
    database.notification.deleteMany({ where: { id: { in: noticeIds } } }),
    database.captureReceipt.deleteMany({ where: { taskId: { in: taskIds } } }),
    database.task.deleteMany({ where: { id: { in: taskIds } } }),
    database.pushSubscription.deleteMany({ where: { endpoint } }),
  ]);
  if (ownsReport) await database.weeklySummary.delete({ where: { weekStart } });
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: Hassan's phone journey from the weekly summary to My requests`, async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const messages = copy[locale];
    const prefix = `j9-phone-${randomUUID()}`;
    const noticeId = `${prefix}-weekly`;
    const endpoint = `https://fcm.googleapis.com/fcm/send/${prefix}`;
    const done = makeTask(prefix, "Done", "2026-11-05", {
      status: "DONE",
      completedAt: new Date("2026-11-05T09:00:00.000Z"),
    });
    const active = makeTask(prefix, "In progress", "2026-11-17", {
      status: "IN_PROGRESS",
    });
    const pending = makeTask(prefix, "Awaiting acceptance", null, {
      acceptance: "PENDING",
    });
    const privateTask = makeTask(prefix, "Private fixture", "2026-10-06", {
      isPrivate: true,
    });
    const late = Array.from({ length: 6 }, (_, index) =>
      makeTask(prefix, `Overdue ${index + 1}`, "2026-10-14", {
        requesterId: yousif,
      }),
    );
    let ownsReport = false;
    try {
      await database.$transaction(async (transaction) => {
        await transaction.task.createMany({
          data: [done, active, pending, privateTask, ...late],
        });
        const snapshot = await captureWeeklySummary(
          transaction,
          week,
          publishedAt,
          publishedAt,
        );
        await transaction.weeklySummary.create({
          data: { weekStart, publishedAt, snapshot },
        });
        await transaction.notification.create({
          data: {
            id: noticeId,
            userId: hassan,
            type: weeklySummaryNotificationType,
            dedupeKey: `${weeklySummaryNotificationPrefix}${hassan}:${week}`,
            createdAt: publishedAt,
            data: { weekStart: week },
          },
        });
        await transaction.pushSubscription.create({
          data: {
            userId: hassan,
            endpoint,
            p256dh: "fixture-public-key",
            auth: "fixture-auth",
            createdAt,
          },
        });
      });
      ownsReport = true;
      await withPhone(browser, locale, "hassan", async (page) => {
        expect(
          (await page.goto("/", { waitUntil: "domcontentloaded" }))?.status(),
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
        await expect(page.locator("[data-notifications-badge]")).toBeVisible({
          timeout: 45_000,
        });

        const tray = await openTray(page, locale);
        const weekly = tray.locator("[data-notification-kind=weeklySummary]");
        await expect(weekly).toContainText(
          messages.Notifications.weeklySummaryReady,
          { timeout: 45_000 },
        );
        await tapLink(page, weekly, reportPath);
        await expect(
          page.getByRole("heading", { name: messages.WeeklySummary.title }),
        ).toBeFocused({ timeout: 45_000 });
        await expect(page.locator("[data-weekly-summary-metric]")).toHaveCount(
          4,
        );
        const [dashboard] = await Promise.all([
          readDashboard(page),
          tapLink(
            page,
            page.getByRole("link", {
              name: messages.WeeklySummary.openOverview,
            }),
            "/overview",
          ),
        ]);
        expect(dashboard.status()).toBe(200);

        const tiles = page.locator("[data-overview-tile]");
        await expect(tiles).toHaveCount(4);
        const attention = page.locator("[data-overview-attention]");
        await expect(
          attention.locator("[data-overview-attention-row]"),
        ).toHaveCount(5, { timeout: 45_000 });
        const lateButton = page
          .locator('[data-overview-tile="late"]')
          .getByRole("button");
        const [result] = await Promise.all([
          readDashboard(page, "late"),
          lateButton.tap(),
        ]);
        expect(result.status()).toBe(200);
        const drillDown = overviewTileDataSchema.parse(await result.json());
        expect(drillDown).toMatchObject({ actorId: hassan, tile: "late" });
        const dialog = page.getByRole("dialog");
        await expect(
          dialog.getByRole("link", { name: late[0].title, exact: true }),
        ).toBeVisible();
        for (const hidden of [privateTask, pending, active, done]) {
          expect(drillDown.tasks.some(({ id }) => id === hidden.id)).toBe(
            false,
          );
          await expect(
            dialog.getByText(hidden.title, { exact: true }),
          ).toHaveCount(0);
        }
        await dialog
          .getByRole("button", { name: messages.Ui.close, exact: true })
          .tap();
        await expect(lateButton).toBeFocused();

        const verbalTitle = `${prefix} ${locale === "ar" ? "قائمة الرعاة" : "Sponsor list"}`;
        const verbal = await captureFromSara(browser, locale, verbalTitle);
        expect(verbal).toMatchObject({
          ownerId: sara,
          requesterId: hassan,
          acceptance: "ACCEPTED",
        });
        await deliverFixtureReceipt(verbal, endpoint, locale);

        const receiptTray = await openTray(page, locale);
        const receipt = receiptTray
          .locator("[data-notification-kind=verbalReceipt]")
          .filter({ hasText: verbalTitle });
        const taskPath = `/tasks/${verbal.id}`;
        await expect(receipt).toHaveAttribute("href", taskPath);
        await expect(receipt).toContainText(locale === "ar" ? "سارة" : "Sara");
        await tapLink(page, receipt, taskPath);
        await expect(
          page
            .locator("[data-task-detail]")
            .getByRole("heading", { name: verbalTitle, exact: true }),
        ).toBeVisible({ timeout: 45_000 });
        const detail = page.getByRole("dialog", { name: verbalTitle });
        await tapLink(
          page,
          detail.getByRole("button", { name: messages.TaskDetail.back }),
          "/overview",
        );

        const home = page
          .getByRole("navigation", { name: messages.Shell.navigationLabel })
          .getByRole("link", { name: messages.Shell.home, exact: true });
        await tapLink(page, home, "/");
        const waiting = page.getByRole("region", {
          name: messages.MyDay.waiting,
        });
        const entry = waiting.getByRole("link", {
          name: messages.MyRequests.title,
          exact: true,
        });
        const [requests] = await Promise.all([
          page.waitForResponse(
            (response) => new URL(response.url()).pathname === requestsApi,
            { timeout: 45_000 },
          ),
          tapLink(page, entry, myRequestsPath),
        ]);
        await expect(
          page.getByRole("heading", {
            name: messages.MyRequests.title,
            level: 1,
          }),
        ).toBeVisible();
        const wrongActor = await page.request.get(requestsApi, {
          headers: { [myRequestsActorHeader]: sara },
        });
        expect(wrongActor.status()).toBe(403);
        expect(requests.status()).toBe(200);
        expect(requests.headers()["cache-control"]).toContain("no-store");
        const own = myRequestsSchema.parse(await requests.json());
        const expected = [done.id, verbal.id, active.id, pending.id];
        expect(own.actorId).toBe(hassan);
        expect(
          own.items
            .filter(({ title }) => title.startsWith(prefix))
            .map(({ id }) => id),
        ).toEqual(expected);

        const rows = page
          .locator("[data-my-request]")
          .filter({ hasText: prefix });
        await expect(rows).toHaveCount(expected.length);
        expect(
          await rows.evaluateAll((items) =>
            items.map((row) => row.getAttribute("data-task-id")),
          ),
        ).toEqual(expected);
        await expect(rows.nth(0)).toContainText(messages.Ui.status.DONE);
        await expect(
          rows.nth(1).getByRole("link", { name: verbalTitle }),
        ).toHaveAttribute("href", taskPath);
        await expect(rows.nth(2)).toContainText(messages.Ui.status.IN_PROGRESS);
        await expect(rows.nth(3)).toContainText(messages.Inbox.outcome.PENDING);
        await expect(
          rows.nth(3).getByRole("link", { name: pending.title }),
        ).toHaveAttribute("href", `/inbox?tab=sent&task=${pending.id}`);
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(375);
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(
          violations.filter(
            ({ impact }) => impact === "serious" || impact === "critical",
          ),
        ).toEqual([]);
        const path = testInfo.outputPath("my-requests-phone.png");
        await page.screenshot({
          animations: "disabled",
          fullPage: true,
          path,
        });
        await testInfo.attach("My requests on phone", { path });
      });
    } finally {
      await cleanFixtures(prefix, noticeId, endpoint, ownsReport);
    }
  });
}
