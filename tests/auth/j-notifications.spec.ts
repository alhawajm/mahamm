import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { User } from "../../src/generated/prisma/client";
import {
  notificationActorHeader,
  notificationFeedSchema,
  notificationUnreadSchema,
} from "../../src/lib/notifications";
import { reminderDetailsHeader } from "../../src/lib/reminders";
import { taskDtoSchema } from "../../src/lib/tasks";
import {
  addCalendarDays,
  deadlineInstant,
  todayInBusinessTz,
} from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P1-10 notifications");
const sender = "layla";
const recipient = "huda";
const recipientId = SEED_IDS.users[recipient];
const fixtureDescription = `P1-10 browser fixture ${randomUUID()}`;
const feedPath = "/api/notifications";
const unreadPath = `${feedPath}/unread`;
const instant = new Date(SEED_REFERENCE_ISO);
const today = todayInBusinessTz(instant);
const midnight = deadlineInstant(today, "00:00");
const beforeToday = new Date(midnight.getTime() - 1);
const dueDate = addCalendarDays(today, 1);
const profiles = { locale: true, theme: true, updatedAt: true } as const;

type Locale = "en" | "ar";
type Theme = "LIGHT" | "DARK";
type TaskSummary = { id: string; title: string };
let originalProfile: Pick<User, keyof typeof profiles>;
let existingUnreadIds: string[];

const wording = (locale: Locale) => (locale === "ar" ? ar : en).Notifications;
const unreadLabel = (locale: Locale, count: number) =>
  wording(locale).bellWithUnread.replace(
    "{count}",
    new Intl.NumberFormat(locale, { numberingSystem: "latn" }).format(count),
  );

const requestHeaders = (now = instant) => ({
  Origin: fixtureOrigin,
  "x-mahamm-test-now": now.toISOString(),
});
const bell = (page: Page) => page.locator("[data-notifications-trigger]");
const badge = (page: Page) => page.locator("[data-notifications-badge]");
const noticeLink = (panel: Locator, title: string) =>
  panel.getByRole("link").filter({ hasText: title });

async function createFixture(
  request: APIRequestContext,
  title: string,
  kind: "request" | "receipt" | "direct",
  at = instant,
): Promise<TaskSummary> {
  const assignment =
    kind === "receipt"
      ? { requesterId: recipientId }
      : { ownerId: recipientId, assignDirectly: kind === "direct" };
  const response = await request.post("/api/tasks", {
    headers: requestHeaders(at),
    data: { title, description: fixtureDescription, dueDate, ...assignment },
  });
  expect(response.status()).toBe(201);
  const task = taskDtoSchema.parse(await response.json());
  expect(task.acceptance).toBe(kind === "request" ? "PENDING" : "ACCEPTED");
  return { id: task.id, title: task.title };
}

async function fixtureNotice(taskId: string) {
  return database.notification.findFirstOrThrow({
    where: { taskId, userId: recipientId },
    select: { id: true, readAt: true, createdAt: true },
  });
}

async function readCount(
  response: Pick<APIResponse, "status" | "headers" | "json">,
) {
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  return notificationUnreadSchema.parse(await response.json()).unreadCount;
}

async function unread(request: APIRequestContext) {
  return readCount(
    await request.get(unreadPath, {
      headers: { ...requestHeaders(), [reminderDetailsHeader]: "2" },
    }),
  );
}

async function navigateHome(page: Page, timeout = 30_000) {
  const [badgeResponse, document] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === unreadPath &&
        response.request().method() === "GET",
      { timeout },
    ),
    page.goto("/", { waitUntil: "domcontentloaded" }),
  ]);
  expect(document?.status()).toBe(200);
  expect(badgeResponse.request().headers()[notificationActorHeader]).toBe(
    recipientId,
  );
  expect(badgeResponse.request().headers()[reminderDetailsHeader]).toBe("2");
  return readCount(badgeResponse);
}

async function setSession(
  page: Page,
  locale: Locale,
  theme: Theme,
  width: 375 | 1440,
) {
  await database.user.update({
    where: { id: recipientId },
    data: { theme, locale },
  });
  await signInTaskPersona(page.request, recipient);
  await page.setViewportSize({ width, height: width === 375 ? 844 : 1000 });
  await page.setExtraHTTPHeaders({ "x-mahamm-test-now": SEED_REFERENCE_ISO });
  await page.clock.setFixedTime(instant);
}

async function openHome(
  page: Page,
  locale: Locale,
  theme: Theme,
  expectedUnread: number,
) {
  expect(await navigateHome(page)).toBe(expectedUnread);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page.locator("html")).toHaveAttribute(
    "dir",
    locale === "ar" ? "rtl" : "ltr",
  );
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme",
    theme.toLowerCase(),
  );
}

async function openNotifications(page: Page, locale: Locale, keyboard = false) {
  if (keyboard) {
    await bell(page).focus();
    await page.keyboard.press("Enter");
  } else {
    await bell(page).click();
  }
  const panel = page.getByRole("dialog", {
    name: wording(locale).title,
    exact: true,
  });
  await expect(panel).toBeVisible();
  return panel;
}

async function expectTouchTarget(locator: Locator) {
  const bounds = await locator.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(44);
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
}

async function expectAccessible(panel: Locator, page: Page) {
  const selector = '[role="dialog"]';
  await expect(panel).toBeVisible();
  const { violations } = await new AxeBuilder({ page })
    .include(selector)
    .analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

function readWrite(page: Page) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === feedPath &&
      response.request().method() === "PATCH",
  );
}

test.describe("P1-10 in-app notifications", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    await seedDatabase(database);
    const context = await browser.newContext({ baseURL: fixtureOrigin });
    try {
      await signInTaskPersona(context.request, recipient);
      const page = await context.newPage();
      // Allow the isolated dev server to compile the signed-in shell on a cold checkout.
      await navigateHome(page, 150_000);
      await expect(bell(page)).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test.beforeEach(async ({ request }) => {
    originalProfile = await database.user.findUniqueOrThrow({
      where: { id: recipientId },
      select: profiles,
    });
    existingUnreadIds = (
      await database.notification.findMany({
        where: { userId: recipientId, readAt: null },
        select: { id: true },
      })
    ).map(({ id }) => id);
    await signInTaskPersona(request, sender);
  });

  test.afterEach(async () => {
    const fixtureTasks = await database.task.findMany({
      where: { description: fixtureDescription },
      select: { id: true },
    });
    const taskIds = fixtureTasks.map(({ id }) => id);
    await database.$transaction([
      database.notification.deleteMany({ where: { taskId: { in: taskIds } } }),
      database.task.deleteMany({ where: { id: { in: taskIds } } }),
      database.notification.updateMany({
        where: { userId: recipientId, id: { in: existingUnreadIds } },
        data: { readAt: null },
      }),
      database.user.update({
        where: { id: recipientId },
        data: originalProfile,
      }),
    ]);
  });

  test.afterAll(async () => {
    await database.$disconnect();
  });

  test("a stale session actor cannot read or mark notifications after an account switch", async ({
    page,
    request,
  }) => {
    await signInTaskPersona(page.request, recipient);
    const pending = await createFixture(
      request,
      "Confirm the guest list",
      "request",
    );
    const unreadBefore = await unread(page.request);
    const staleSession = {
      ...requestHeaders(),
      [notificationActorHeader]: SEED_IDS.users[sender],
    };
    for (const response of await Promise.all([
      page.request.get(feedPath, { headers: staleSession }),
      page.request.get(unreadPath, { headers: staleSession }),
      page.request.patch(feedPath, {
        headers: staleSession,
        data: { all: true },
      }),
    ])) {
      expect(response.status()).toBe(403);
      expect(response.headers()["cache-control"]).toContain("no-store");
      expect(await response.json()).toMatchObject({
        error: { code: "FORBIDDEN" },
      });
    }
    expect(await unread(page.request)).toBe(unreadBefore);
    expect((await fixtureNotice(pending.id)).readAt).toBeNull();
  });

  test("older tabs can page and clear the reminder kinds they understand", async ({
    page,
    request,
  }) => {
    await signInTaskPersona(page.request, recipient);
    const task = await createFixture(
      request,
      "Confirm the delivery date",
      "receipt",
    );
    const receipt = await fixtureNotice(task.id);
    const reminder = await database.notification.create({
      data: {
        type: "OVERDUE_REQUESTER",
        taskId: task.id,
        userId: recipientId,
        dedupeKey: `test:compat-overdue:${task.id}`,
        data: { dueDate: addCalendarDays(today, -3) },
        createdAt: instant,
      },
    });
    const stale = await database.notification.create({
      data: {
        type: "STALE_REQUESTER",
        taskId: task.id,
        userId: recipientId,
        dedupeKey: `test:compat-stale:${task.id}`,
        data: { lastActivityAt: beforeToday.toISOString() },
        createdAt: instant,
      },
    });
    await database.notification.createMany({
      data: Array.from({ length: 30 }, (_, index) => ({
        type: "COMMENT",
        taskId: task.id,
        userId: recipientId,
        dedupeKey: `test:compat-comment:${task.id}:${index}`,
        createdAt: beforeToday,
      })),
    });
    const old = { ...requestHeaders(), [notificationActorHeader]: recipientId };
    const previous = { ...old, [reminderDetailsHeader]: "1" };
    const current = { ...old, [reminderDetailsHeader]: "2" };
    const getFeed = async (path: string, headers: Record<string, string>) => {
      const response = await page.request.get(path, { headers });
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("no-store");
      return notificationFeedSchema.parse(await response.json());
    };

    const oldPage = await getFeed(feedPath, old);
    if (!oldPage.nextCursor)
      throw new Error("Expected a paginated legacy tray.");
    const olderPage = await getFeed(
      `${feedPath}?cursor=${encodeURIComponent(oldPage.nextCursor)}`,
      old,
    );
    const legacyItems = [
      ...Object.values(oldPage.groups).flat(),
      ...Object.values(olderPage.groups).flat(),
    ];
    expect(legacyItems.map(({ id }) => id)).toContain(receipt.id);
    expect(legacyItems.map(({ id }) => id)).not.toContain(reminder.id);
    expect(legacyItems.map(({ id }) => id)).not.toContain(stale.id);
    expect(
      await readCount(await page.request.get(unreadPath, { headers: old })),
    ).toBe(oldPage.unreadCount);
    expect(await unread(page.request)).toBe(oldPage.unreadCount + 2);

    const attempt = await page.request.patch(feedPath, {
      headers: old,
      data: { id: reminder.id },
    });
    expect(await readCount(attempt)).toBe(oldPage.unreadCount);
    const clear = await page.request.patch(feedPath, {
      headers: old,
      data: { all: true },
    });
    const remaining = await readCount(clear);
    expect(await unread(page.request)).toBe(remaining + 2);
    expect(
      (
        await database.notification.findUniqueOrThrow({
          where: { id: reminder.id },
        })
      ).readAt,
    ).toBeNull();
    const previousPage = await getFeed(feedPath, previous);
    expect(previousPage.unreadCount).toBe(remaining + 1);
    expect(previousPage.groups.today).toContainEqual(
      expect.objectContaining({
        id: reminder.id,
        kind: "overdueRequester",
        readAt: null,
      }),
    );
    expect(previousPage.groups.today.map(({ id }) => id)).not.toContain(
      stale.id,
    );
    expect(
      await readCount(
        await page.request.get(unreadPath, { headers: previous }),
      ),
    ).toBe(remaining + 1);
    expect(
      await readCount(
        await page.request.patch(feedPath, {
          headers: previous,
          data: { all: true },
        }),
      ),
    ).toBe(remaining);
    const currentPage = await getFeed(feedPath, current);
    expect(currentPage.unreadCount).toBe(remaining + 1);
    expect(currentPage.groups.today).toContainEqual(
      expect.objectContaining({
        id: stale.id,
        kind: "staleRequester",
        readAt: null,
      }),
    );
    const marked = await page.request.patch(feedPath, {
      headers: current,
      data: { id: stale.id },
    });
    expect(await readCount(marked)).toBe(remaining);
    expect(
      (
        await database.notification.findUniqueOrThrow({
          where: { id: stale.id },
        })
      ).readAt,
    ).toEqual(instant);
  });

  for (const locale of ["en", "ar"] as const) {
    const copy = wording(locale);

    test(`${locale}: scheduled reminders use system copy and open the task or Sent Inbox`, async ({
      page,
      request,
    }) => {
      test.setTimeout(90_000);
      const phone = locale === "ar";
      const theme = phone ? "DARK" : "LIGHT";
      await setSession(page, locale, theme, phone ? 375 : 1440);
      const baseline = await unread(page.request);
      const overdue = await createFixture(
        request,
        "Confirm the transport booking",
        "receipt",
      );
      const response = await page.request.post("/api/tasks", {
        headers: requestHeaders(),
        data: {
          title: "Confirm the guest transport list",
          description: fixtureDescription,
          ownerId: SEED_IDS.users[sender],
          dueDate,
        },
      });
      expect(response.status()).toBe(201);
      const waiting = taskDtoSchema.parse(await response.json());
      expect(waiting.acceptance).toBe("PENDING");
      await database.notification.createMany({
        data: [
          {
            type: "OVERDUE_REQUESTER",
            taskId: overdue.id,
            userId: recipientId,
            dedupeKey: `test:overdue:${overdue.id}`,
            data: { dueDate: addCalendarDays(today, -3) },
            createdAt: instant,
          },
          {
            type: "STALE_REQUESTER",
            taskId: overdue.id,
            userId: recipientId,
            dedupeKey: `test:stale:${overdue.id}`,
            data: { lastActivityAt: beforeToday.toISOString() },
            createdAt: instant,
          },
          {
            type: "REQUEST_NO_RESPONSE",
            taskId: waiting.id,
            userId: recipientId,
            dedupeKey: `test:waiting:${waiting.id}`,
            createdAt: instant,
          },
        ],
      });

      await openHome(page, locale, theme, baseline + 4);
      const panel = await openNotifications(page, locale, !phone);
      const overdueLink = panel.getByRole("link").filter({
        hasText: copy.activity.overdueRequester.replace(
          "<task></task>",
          overdue.title,
        ),
      });
      const waitingHref = `/inbox?tab=sent&task=${waiting.id}`;
      const waitingLink = panel.getByRole("link").filter({
        hasText: copy.activity.requestNoResponse.replace(
          "<task></task>",
          waiting.title,
        ),
      });
      await expect(overdueLink).toHaveAttribute(
        "href",
        `/tasks/${overdue.id}`,
        {
          timeout: 30_000,
        },
      );
      const staleLink = panel.getByRole("link").filter({
        hasText: copy.activity.staleRequester.replace(
          "<task></task>",
          overdue.title,
        ),
      });
      await expect(staleLink).toHaveAttribute("href", `/tasks/${overdue.id}`);
      await expect(waitingLink).toHaveAttribute("href", waitingHref);
      await expectTouchTarget(waitingLink);
      if (phone) await waitingLink.click();
      else await waitingLink.press("Enter");
      await expect(page).toHaveURL(new URL(waitingHref, fixtureOrigin).href, {
        timeout: 30_000,
      });
      await expect(panel).toBeHidden();
    });

    test(`${locale} desktop: the bell groups updates across Bahrain midnight and supports keyboard catch-up`, async ({
      page,
      request,
      context,
    }) => {
      const theme = locale === "en" ? "LIGHT" : "DARK";
      await setSession(page, locale, theme, 1440);
      const baseline = await unread(page.request);
      const receipt = await createFixture(
        request,
        "Book the briefing room",
        "receipt",
        beforeToday,
      );
      const direct = await createFixture(
        request,
        "Review a speaker proposal",
        "direct",
        midnight,
      );
      const [earlierNotice, todayNotice] = await Promise.all([
        fixtureNotice(receipt.id),
        fixtureNotice(direct.id),
      ]);
      expect(earlierNotice.createdAt).toEqual(beforeToday);
      expect(todayNotice.createdAt).toEqual(midnight);
      const response = await page.request.get(feedPath, {
        headers: requestHeaders(),
      });
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("no-store");
      const { groups } = notificationFeedSchema.parse(await response.json());
      expect(groups.today).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: todayNotice.id,
            kind: "directAssigned",
          }),
        ]),
      );
      expect(groups.earlier).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: earlierNotice.id,
            kind: "verbalReceipt",
          }),
        ]),
      );

      await openHome(page, locale, theme, baseline + 2);
      await expectTouchTarget(bell(page));
      await expect(bell(page)).toHaveAccessibleName(
        unreadLabel(locale, baseline + 2),
      );
      await expect(badge(page)).toBeVisible();
      const isFeed = (url: URL) => url.pathname === feedPath;
      await page.route(isFeed, (route) => route.fulfill({ status: 503 }));
      const panel = await openNotifications(page, locale, true);
      await expect(panel.getByRole("alert")).toHaveText(copy.unavailable);
      await page.unroute(isFeed);
      await panel
        .getByRole("button", { name: copy.retry, exact: true })
        .press("Enter");
      await expect(
        panel.getByRole("heading", { name: copy.today, exact: true }),
      ).toBeVisible();
      await expect(
        panel.getByRole("heading", { name: copy.earlier, exact: true }),
      ).toBeVisible();
      await expect(panel).toContainText(
        new RegExp(
          `${copy.today}.*${direct.title}.*${copy.earlier}.*${receipt.title}`,
          "s",
        ),
      );
      await expect(noticeLink(panel, receipt.title)).toHaveAttribute(
        "href",
        `/tasks/${receipt.id}`,
      );
      const directLink = noticeLink(panel, direct.title);
      await expect(directLink).toHaveAttribute("href", `/tasks/${direct.id}`);
      await expectTouchTarget(directLink);
      await expectTouchTarget(
        panel.getByRole("button", { name: copy.close, exact: true }),
      );
      const bounds = await panel.boundingBox();
      expect(bounds?.width).toBeLessThan(1440);
      await expectAccessible(panel, page);
      await page.keyboard.press("Tab");
      expect(
        await panel.evaluate((node) => node.contains(document.activeElement)),
      ).toBe(true);

      await context.setOffline(true);
      try {
        await expect(
          panel.getByText(copy.offline, { exact: true }),
        ).toBeVisible();
        await expect(directLink).toHaveCount(0);
      } finally {
        await context.setOffline(false);
      }
      await expect(directLink).toBeVisible();

      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(bell(page)).toBeFocused();
      expect(await unread(page.request)).toBe(baseline + 2);
      expect((await fixtureNotice(direct.id)).readAt).toBeNull();
      expect((await fixtureNotice(receipt.id)).readAt).toBeNull();

      await openNotifications(page, locale, true);
      const markAll = panel.getByRole("button", {
        name: copy.markAllRead,
        exact: true,
      });
      await expectTouchTarget(markAll);
      let rejectNextWrite = true;
      await page.route(isFeed, async (route) => {
        if (route.request().method() !== "PATCH" || !rejectNextWrite) {
          await route.fallback();
          return;
        }
        rejectNextWrite = false;
        await route.fulfill({ status: 503 });
      });
      await markAll.focus();
      const [failed] = await Promise.all([
        readWrite(page),
        page.keyboard.press("Enter"),
      ]);
      expect(failed.status()).toBe(503);
      await expect(
        panel.getByText(copy.markFailed, { exact: true }),
      ).toBeVisible();
      await expect(directLink).toHaveAttribute("data-unread", "true");
      expect((await fixtureNotice(direct.id)).readAt).toBeNull();
      const retry = panel.getByRole("button", {
        name: copy.retry,
        exact: true,
      });
      const [marked] = await Promise.all([
        readWrite(page),
        retry.press("Enter"),
      ]);
      expect(marked.request().postDataJSON()).toEqual({ all: true });
      expect(await readCount(marked)).toBe(0);
      await expect(badge(page)).toHaveCount(0);
      expect((await fixtureNotice(direct.id)).readAt).not.toBeNull();
      expect((await fixtureNotice(receipt.id)).readAt).not.toBeNull();
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(bell(page)).toHaveAccessibleName(copy.title);
      await openNotifications(page, locale, true);
      await expect(directLink).toBeVisible();
      await expect(noticeLink(panel, receipt.title)).toBeVisible();

      await directLink.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(
        new URL(`/tasks/${direct.id}`, fixtureOrigin).href,
      );
      await expect(page.locator("[data-task-detail]")).toBeVisible();
      await expect(panel).toBeHidden();
    });

    test(`${locale} phone: a new request links to its Inbox item and hidden notices cannot be read`, async ({
      page,
      request,
    }) => {
      const theme = locale === "en" ? "DARK" : "LIGHT";
      await setSession(page, locale, theme, 375);
      const baseline = await unread(page.request);
      const receipt = await createFixture(
        request,
        "Confirm the venue booking",
        "receipt",
        beforeToday,
      );
      const hidden = await createFixture(request, "Private fixture", "receipt");
      const hiddenNotice = await fixtureNotice(hidden.id);
      const changed = await request.patch(`/api/tasks/${hidden.id}`, {
        headers: requestHeaders(),
        data: { isPrivate: true },
      });
      expect(changed.status()).toBe(200);
      expect(taskDtoSchema.parse(await changed.json()).isPrivate).toBe(true);
      expect(await unread(page.request)).toBe(baseline + 1);
      const hiddenRead = await page.request.patch(feedPath, {
        headers: requestHeaders(),
        data: { id: hiddenNotice.id },
      });
      expect(await readCount(hiddenRead)).toBe(baseline + 1);

      await openHome(page, locale, theme, baseline + 1);
      await expect(bell(page)).toHaveAccessibleName(
        unreadLabel(locale, baseline + 1),
      );
      const pending = await createFixture(
        request,
        "Check arrival dates",
        "request",
      );
      const pendingNotice = await fixtureNotice(pending.id);
      const senderUnread = await unread(request);
      const foreignRead = await request.patch(feedPath, {
        headers: requestHeaders(),
        data: { id: pendingNotice.id },
      });
      expect(await readCount(foreignRead)).toBe(senderUnread);
      expect((await fixtureNotice(pending.id)).readAt).toBeNull();

      const panel = await openNotifications(page, locale);
      await expect
        .poll(async () => {
          const bounds = await panel.boundingBox();
          return (
            bounds &&
            [bounds.x, bounds.y, bounds.width, bounds.height].map(Math.round)
          );
        })
        .toEqual([0, 0, 375, 844]);
      await expect(noticeLink(panel, hidden.title)).toHaveCount(0);
      await expect(noticeLink(panel, receipt.title)).toBeVisible();
      const requestLink = noticeLink(panel, pending.title);
      const inbox = `/inbox?tab=received&task=${encodeURIComponent(pending.id)}`;
      await expect(requestLink).toHaveAttribute("href", inbox);
      await expectAccessible(panel, page);

      const [marked] = await Promise.all([
        readWrite(page),
        requestLink.click(),
      ]);
      expect(marked.request().postDataJSON()).toEqual({ id: pendingNotice.id });
      expect(await readCount(marked)).toBe(baseline + 1);
      await expect(panel).toBeHidden();
      await expect(page).toHaveURL(new URL(inbox, fixtureOrigin).href);
      const card = page.getByRole("article", {
        name: pending.title,
        exact: true,
      });
      await expect(card).toBeVisible();
      await expect(
        card.getByRole("heading", { name: pending.title }),
      ).toBeFocused();
      await expect(bell(page)).toHaveAccessibleName(
        unreadLabel(locale, baseline + 1),
      );
      expect((await fixtureNotice(pending.id)).readAt).not.toBeNull();
      expect((await fixtureNotice(hidden.id)).readAt).toBeNull();
      expect((await fixtureNotice(receipt.id)).readAt).toBeNull();
    });
  }
});
