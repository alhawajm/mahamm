import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type CDPSession,
  type Locator,
  type Page,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import {
  PrismaClient,
  type Prisma,
  type User,
} from "../../src/generated/prisma/client";
import { fixedClock, systemClock } from "../../src/lib/clock";
import {
  addCalendarDays,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../src/lib/time";
import { getMyDay } from "../../src/server/services/my-day";

const origin = "http://localhost:3104";
const endpoint = "/api/my-day";
const prefix = `j05-${randomUUID()}-`;
const instant = new Date(SEED_REFERENCE_ISO);
const fixedToday = todayInBusinessTz(instant);
const users = SEED_IDS.users;
type Locale = "en" | "ar";
type Persona = "sara" | "layla";
type Theme = "LIGHT" | "DARK";

function requireTestDatabase() {
  const connection = process.env.TEST_DATABASE_URL;
  if (connection) {
    try {
      const url = new URL(connection);
      if (
        ["postgres:", "postgresql:"].includes(url.protocol) &&
        decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
      )
        return connection;
    } catch {
      // Never disclose the fixture database connection string.
    }
  }
  throw new Error("J5 requires a dedicated PostgreSQL _test database.");
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5_000,
  }),
  log: [],
  errorFormat: "minimal",
});
const preferenceSelect = {
  locale: true,
  theme: true,
  updatedAt: true,
} as const;
let originalPreferences: Pick<User, keyof typeof preferenceSelect | "id">[] =
  [];

async function signIn(request: APIRequestContext, persona: Persona) {
  try {
    const response = await request.get("/api/auth/csrf");
    if (response.status() !== 200) throw new Error();
    const csrf: unknown = await response.json();
    if (
      !csrf ||
      typeof csrf !== "object" ||
      !("csrfToken" in csrf) ||
      typeof csrf.csrfToken !== "string" ||
      !csrf.csrfToken
    )
      throw new Error();
    const callback = await request.post("/api/auth/callback/test-persona", {
      headers: { Origin: origin, "X-Auth-Return-Redirect": "1" },
      form: { persona, csrfToken: csrf.csrfToken, callbackUrl: origin },
      maxRedirects: 0,
    });
    if (callback.status() >= 500) throw new Error();
    const result: unknown = await callback.json();
    if (
      !result ||
      typeof result !== "object" ||
      !("url" in result) ||
      typeof result.url !== "string"
    )
      throw new Error();
    const destination = new URL(result.url, origin);
    if (destination.origin !== origin || destination.searchParams.has("error"))
      throw new Error();
  } catch {
    throw new Error("The isolated J5 test persona could not sign in.");
  }
}

function task(
  title: string,
  persona: Persona,
  day: string,
  overrides: Partial<Prisma.TaskUncheckedCreateInput> = {},
) {
  return database.task.create({
    data: {
      id: `${prefix}${randomUUID()}`,
      title,
      ownerId: users[persona],
      requesterId: users[persona],
      creatorId: users[persona],
      acceptance: "ACCEPTED",
      dueDate: calendarDateToStorage(day),
      createdAt: instant,
      lastActivityAt: instant,
      ...overrides,
    },
    select: { id: true, title: true },
  });
}

const heading = (page: Page, name: string) =>
  page.locator(`#my-day-${name}-heading`);
const section = (page: Page, name: string) =>
  page.locator(`section[aria-labelledby="my-day-${name}-heading"]`);
const row = (page: Page | Locator, id: string) =>
  page.locator(`li[data-task-id="${id}"]`);
const titleButton = (taskRow: Locator) => taskRow.locator("[data-task-open]");

async function setSession(
  context: BrowserContext,
  persona: Persona,
  locale: Locale,
  theme: Theme,
) {
  await database.user.update({
    where: { id: users[persona] },
    data: { locale, theme },
  });
  await signIn(context.request, persona);
}

async function openDay(page: Page) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (value) =>
        value.request().method() === "GET" &&
        new URL(value.url()).pathname === endpoint,
    ),
    page.goto("/"),
  ]);
  expect(response.status()).toBe(200);
  await expect(page.locator("[data-my-day]")).toBeVisible();
}

async function physicalKey(
  target: Locator,
  letter: "j" | "k" | "s" | "d",
  locale: Locale,
) {
  if (locale === "en") {
    await target.press(letter);
  } else {
    const keys = { j: "ت", k: "ن", s: "س", d: "ي" };
    await target.dispatchEvent("keydown", {
      key: keys[letter],
      code: `Key${letter.toUpperCase()}`,
      bubbles: true,
      cancelable: true,
    });
  }
}

async function expectWrite(
  page: Page,
  pathname: string,
  method: "POST" | "PATCH",
  action: () => Promise<void>,
) {
  const [response] = await Promise.all([
    waitForWrite(page, pathname, method),
    action(),
  ]);
  expect(response.status()).toBe(200);
}

function waitForWrite(page: Page, pathname: string, method: "POST" | "PATCH") {
  return page.waitForResponse(
    (value) =>
      value.request().method() === method &&
      new URL(value.url()).pathname === pathname,
    { timeout: 10_000 },
  );
}

async function boundsOf(target: Locator) {
  await target.evaluate((element) =>
    element.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: "instant",
    }),
  );
  const bounds = await target.boundingBox();
  if (!bounds) throw new Error("The gesture target has no visible bounds.");
  return bounds;
}

async function swipe(client: CDPSession, target: Locator, delta: number) {
  const bounds = await boundsOf(target);
  const x = bounds.x + bounds.width / 2 - delta / 2;
  const y = bounds.y + bounds.height / 2;
  await expectTouchHit(target, { x, y });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  for (const fraction of [0.25, 0.5, 0.75, 1]) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x + fraction * delta, y }],
    });
  }
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
}

async function expectTouchHit(
  target: Locator,
  point: { x: number; y: number },
) {
  const directHit = await target.evaluate(
    (element, { x, y }) => element.contains(document.elementFromPoint(x, y)),
    point,
  );
  expect(directHit, "Touch must hit the intended task control").toBe(true);
}

/** Freeze only the read projection. The real route still authenticates first. */
async function freezeDay(
  page: Page,
  persona: Persona,
  fixtureTasksOnly = false,
) {
  const actor = await database.user.findUniqueOrThrow({
    where: { id: users[persona] },
    select: { id: true, role: true, active: true },
  });
  const day = await getMyDay(database, actor, fixedClock(instant));
  if (fixtureTasksOnly)
    day.tasks = day.tasks.filter(({ id }) => id.startsWith(prefix));
  await page.clock.setFixedTime(instant);
  await page.route(`**${endpoint}`, async (route) => {
    try {
      const response = await route.fetch();
      if (!response.ok()) await route.fulfill({ response });
      else await route.fulfill({ response, json: day });
    } catch {
      // Playwright transport exceptions can include request/session headers.
      throw new Error("The J5 fixture clock could not load My Day.");
    }
  });
}

test.describe("J5 My Day", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000); // Cold development compilation is test setup.
    await seedDatabase(database);
    originalPreferences = await database.user.findMany({
      where: { id: { in: [users.sara, users.layla] } },
      select: { ...preferenceSelect, id: true },
    });
    const context = await browser.newContext({ baseURL: origin });
    try {
      await signIn(context.request, "sara");
      const methodOptions = { headers: { Origin: origin } };
      const statuses = await Promise.all([
        context.request.get(endpoint),
        context.request.post(`/api/tasks/${prefix}missing/status`, {
          ...methodOptions,
          data: { action: "START" },
        }),
        context.request.patch(`/api/tasks/${prefix}missing`, {
          ...methodOptions,
          data: { dueDate: fixedToday },
        }),
      ])
        .then((responses) => responses.map((response) => response.status()))
        .catch(() => {
          throw new Error("Could not warm the isolated J5 routes.");
        });
      expect(statuses).toEqual([200, 404, 404]);
      await openDay(await context.newPage());
    } finally {
      await context.close();
    }
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // Clean up only J5-owned tasks. Activity remains append-only.
    await database.task.deleteMany({ where: { id: { startsWith: prefix } } });
  });

  test.afterAll(async () => {
    try {
      for (const { id, ...data } of originalPreferences)
        await database.user.update({ where: { id }, data });
    } finally {
      await database.$disconnect();
    }
  });

  for (const locale of ["en", "ar"] as const) {
    const messages = locale === "ar" ? ar : en;
    const statuses = messages.Ui.status;

    test(`${locale}: J/K move, Enter opens, and S/D write with rollback`, async ({
      context,
      page,
    }) => {
      const today = todayInBusinessTz(systemClock.now());
      const due = addCalendarDays(today, 1);
      const plannedDate = calendarDateToStorage(today);
      const first = await task("Prepare an event brief", "sara", due, {
        plannedDate,
        priority: "URGENT",
      });
      const second = await task("Check the venue map", "sara", due, {
        plannedDate,
        priority: "HIGH",
      });
      const firstRow = row(section(page, "today"), first.id);
      const firstTitle = titleButton(firstRow);
      const secondTitle = titleButton(row(section(page, "today"), second.id));
      const statusPath = `/api/tasks/${first.id}/status`;

      await setSession(context, "sara", locale, "LIGHT");
      await page.setViewportSize({ width: 1440, height: 1000 });
      await openDay(page);
      await expect(firstTitle).toBeVisible();
      await firstRow
        .getByRole("button", { name: statuses.TODO, exact: true })
        .click({ button: "right" });
      const statusMenu = page.getByRole("menu");
      await expect(
        statusMenu.getByRole("menuitem", {
          name: statuses.IN_PROGRESS,
          exact: true,
        }),
      ).toBeVisible();
      await page.keyboard.press("Escape");

      await firstTitle.focus();
      await physicalKey(firstTitle, "j", locale);
      await expect(secondTitle).toBeFocused();
      await physicalKey(secondTitle, "k", locale);
      await expect(firstTitle).toBeFocused();
      await firstTitle.press("Enter");
      const detail = page.getByRole("dialog", {
        name: first.title,
        exact: true,
      });
      await expect(detail).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(detail).toHaveCount(0);
      await expect(firstTitle).toBeFocused();

      const capture = page.locator("#capture-input-desktop");
      await capture.focus();
      await physicalKey(capture, "s", locale);
      await expect(capture).toBeFocused();
      await expect(
        firstRow.getByRole("button", { name: statuses.TODO, exact: true }),
      ).toBeVisible();

      await firstTitle.focus();
      const start = () => physicalKey(firstTitle, "s", locale);
      const reply = Promise.withResolvers<void>();
      await page.route(`**${statusPath}`, async (route) => {
        await reply.promise;
        await route.fulfill({ status: 503 });
      });
      const rejectedStart = waitForWrite(page, statusPath, "POST");
      try {
        await start();
        await expect(
          firstRow.getByRole("button", {
            name: statuses.IN_PROGRESS,
            exact: true,
          }),
        ).toBeVisible();
      } finally {
        reply.resolve();
      }
      expect((await rejectedStart).status()).toBe(503);
      await expect(
        page.getByText(messages.MyDay.couldNotSave, { exact: true }),
      ).toBeVisible();
      const dismissFeedback = page.getByRole("button", {
        name: messages.Capture.closeToast,
      });
      await dismissFeedback.click();
      await expect(
        firstRow.getByRole("button", { name: statuses.TODO, exact: true }),
      ).toBeVisible();
      expect(
        await database.task.count({ where: { id: first.id, status: "TODO" } }),
      ).toBe(1);
      await page.unroute(`**${statusPath}`);
      await expectWrite(page, statusPath, "POST", start);
      await expect(
        firstRow.getByRole("button", {
          name: statuses.IN_PROGRESS,
          exact: true,
        }),
      ).toBeVisible();
      expect(
        await database.task.count({
          where: { id: first.id, status: "IN_PROGRESS" },
        }),
      ).toBe(1);
      await dismissFeedback.click();
      await expectWrite(page, statusPath, "POST", () =>
        physicalKey(firstTitle, "d", locale),
      );
      await expect(firstRow).toHaveCount(0);
      await expect(heading(page, "done")).toBeVisible();
      expect(
        await database.task.count({ where: { id: first.id, status: "DONE" } }),
      ).toBe(1);
      await dismissFeedback.click();

      const secondRow = row(section(page, "today"), second.id);
      const secondPath = `/api/tasks/${second.id}`;
      await secondRow.hover();
      await secondRow
        .getByRole("button", { name: messages.MyDay.more })
        .click();
      await page
        .getByRole("menuitem", { name: messages.MyDay.action.SCHEDULE })
        .click();
      const schedule = page.getByRole("dialog", {
        name: messages.MyDay.action.SCHEDULE,
        exact: true,
      });
      await schedule
        .getByRole("button", { name: new RegExp(`^${messages.MyDay.dueDate}`) })
        .click();
      await page
        .getByRole("button", { name: messages.Ui.date.today, exact: true })
        .click();
      await page.route(`**${secondPath}`, (route) =>
        route.fulfill({ status: 404 }),
      );
      await page.route(`**${endpoint}`, (route) =>
        route.fulfill({ status: 503 }),
      );
      const rejectedSchedule = waitForWrite(page, secondPath, "PATCH");
      const failedRefresh = page.waitForResponse(
        (value) =>
          new URL(value.url()).pathname === endpoint && value.status() === 503,
      );
      await schedule
        .getByRole("button", { name: messages.MyDay.dialogs.saveDate })
        .click();
      expect((await rejectedSchedule).status()).toBe(404);
      await failedRefresh;
      await expect(schedule).toHaveCount(0);
      await expect(secondTitle).toHaveCount(0);
      await expect(heading(page, "done")).toBeVisible();
      await expect(
        page.getByText(messages.MyDay.noAccess, { exact: true }),
      ).toBeVisible();
    });

    test(`${locale}: touch swipe changes due date and completes in reading direction`, async ({
      browser,
    }) => {
      const today = todayInBusinessTz(systemClock.now());
      const due = addCalendarDays(today, 2);
      const agenda = { plannedDate: calendarDateToStorage(today) };
      const scheduled = await task(
        "Confirm the supplier brief",
        "sara",
        due,
        agenda,
      );
      const completed = await task("Send the floor plan", "sara", due, agenda);
      const end = locale === "ar" ? -112 : 112;
      const context = await browser.newContext({
        baseURL: origin,
        hasTouch: true,
        isMobile: true,
        viewport: { width: 375, height: 844 },
      });
      try {
        await setSession(context, "sara", locale, "DARK");
        const page = await context.newPage();
        await openDay(page);
        const client = await context.newCDPSession(page);
        const toDo = row(page, completed.id).getByRole("button", {
          name: statuses.TODO,
          exact: true,
        });
        const statusPath = `/api/tasks/${completed.id}/status`;
        let statusRequests = 0;
        page.on("request", (request) => {
          if (
            request.method() === "POST" &&
            new URL(request.url()).pathname === statusPath
          )
            statusRequests++;
        });
        const holdBounds = await boundsOf(toDo);
        const holdPoint = {
          x: holdBounds.x + holdBounds.width / 2,
          y: holdBounds.y + holdBounds.height / 2,
        };
        await expectTouchHit(toDo, holdPoint);
        await client.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [holdPoint],
        });
        const statusMenu = page.getByRole("menu");
        await expect(
          statusMenu.getByRole("menuitem", {
            name: statuses.IN_PROGRESS,
            exact: true,
          }),
        ).toBeVisible();
        await client.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
        await page.keyboard.press("Escape");
        await expect(statusMenu).toHaveCount(0);

        await swipe(client, titleButton(row(page, scheduled.id)), -end);
        const scheduleDialog = page.getByRole("dialog", {
          name: messages.MyDay.action.SCHEDULE,
          exact: true,
        });
        await expect(scheduleDialog).toBeVisible();
        const date = messages.Ui.date;
        await scheduleDialog
          .getByRole("button", {
            name: new RegExp(`^${messages.MyDay.dueDate}`),
          })
          .click();
        await page
          .getByRole("button", { name: date.tomorrow, exact: true })
          .click();
        await expectWrite(page, `/api/tasks/${scheduled.id}`, "PATCH", () =>
          scheduleDialog
            .getByRole("button", {
              name: messages.MyDay.dialogs.saveDate,
              exact: true,
            })
            .click(),
        );
        await expect(scheduleDialog).toHaveCount(0);
        expect(
          await database.task.count({
            where: {
              id: scheduled.id,
              dueDate: calendarDateToStorage(addCalendarDays(today, 1)),
            },
          }),
        ).toBe(1);

        await test.step("Tap the status icon to start after closing the sheet", async () => {
          await boundsOf(toDo);
          await expectWrite(page, statusPath, "POST", () =>
            toDo.tap({ timeout: 5_000 }),
          );
          await expect(
            row(page, completed.id).getByRole("button", {
              name: statuses.IN_PROGRESS,
              exact: true,
            }),
          ).toBeVisible();
          expect(statusRequests).toBe(1);
        });
        await test.step("Swipe toward end to complete", () =>
          expectWrite(page, statusPath, "POST", () =>
            swipe(client, titleButton(row(page, completed.id)), end),
          ));
        await expect(row(section(page, "today"), completed.id)).toHaveCount(0);
        expect(statusRequests).toBe(2);
        expect(
          await database.task.count({
            where: { id: completed.id, status: "DONE" },
          }),
        ).toBe(1);
      } finally {
        await context.close();
      }
    });

    test(`${locale}: empty, offline, retry and all-done states use the current work`, async ({
      context,
      page,
    }) => {
      await setSession(context, "layla", locale, "LIGHT");
      await page.setViewportSize({ width: 375, height: 844 });
      await freezeDay(page, "layla", true);
      await openDay(page);
      await expect(
        page.getByText(messages.MyDay.emptyTitle, { exact: true }),
      ).toBeVisible();
      await context.setOffline(true);
      try {
        await expect(
          page.getByText(messages.MyDay.offline, { exact: true }),
        ).toBeVisible();
      } finally {
        await context.setOffline(false);
      }
      await page.unroute(`**${endpoint}`);
      await page.route(`**${endpoint}`, (route) =>
        route.fulfill({ status: 503 }),
      );
      await page.reload();
      await expect(
        page.getByText(messages.MyDay.unavailable, { exact: true }),
      ).toBeVisible();
      const done = await task("Deliver the final report", "layla", fixedToday, {
        status: "DONE",
        completedAt: instant,
      });
      await page.unroute(`**${endpoint}`);
      await freezeDay(page, "layla", true);
      await page
        .locator("[data-my-day]")
        .getByRole("button", { name: messages.MyDay.retry, exact: true })
        .click();
      await expect(
        page.getByText(messages.MyDay.allDoneTitle, { exact: true }),
      ).toBeVisible();
      const doneSection = section(page, "done");
      const disclosure = heading(page, "done").getByRole("button");
      await expect(disclosure).toHaveAttribute("aria-expanded", "false");
      await disclosure.press("Enter");
      await expect(disclosure).toHaveAttribute("aria-expanded", "true");
      await expect(row(doneSection, done.id)).toBeVisible();
    });

    for (const theme of ["LIGHT", "DARK"] as const) {
      for (const width of [375, 1440]) {
        test(`${locale}/${theme}/${width}: My Day order, accessibility and appearance`, async ({
          context,
          page,
        }) => {
          const persona = "layla";
          await setSession(context, persona, locale, theme);
          const [working, ready, overdue, upcoming, waiting, done, inbox] =
            await Promise.all([
              task(
                locale === "ar"
                  ? "تجهيز قائمة الحضور"
                  : "Prepare the guest list",
                persona,
                fixedToday,
                {
                  status: "IN_PROGRESS",
                  startedAt: instant,
                  priority: "HIGH",
                  projectId: SEED_IDS.projects.gala,
                },
              ),
              task(
                locale === "ar"
                  ? "مراجعة موجز الفعالية مع فريق التسويق"
                  : "Review the event brief with the marketing team",
                persona,
                fixedToday,
                { priority: "URGENT" },
              ),
              task(
                locale === "ar"
                  ? "تأكيد تفاصيل المكان"
                  : "Confirm venue details",
                persona,
                "2026-10-26",
                {
                  rolloverCount: 2,
                  isBlocked: true,
                  blockedReason: "Waiting on venue confirmation",
                  blockedSince: instant,
                },
              ),
              task(
                locale === "ar"
                  ? "ترتيب صور الحملة"
                  : "Organize the campaign photos",
                persona,
                "2026-10-29",
              ),
              task(
                locale === "ar"
                  ? "تنسيق ملف الرعاة"
                  : "Format the sponsor file",
                persona,
                "2026-10-29",
                { ownerId: users.sara },
              ),
              task(
                locale === "ar"
                  ? "مشاركة مسودة الدعوة"
                  : "Share the invitation draft",
                persona,
                fixedToday,
                { status: "DONE", completedAt: instant },
              ),
              task(
                locale === "ar"
                  ? "مراجعة قائمة الرعاة"
                  : "Review the sponsor list",
                persona,
                "2026-10-29",
                {
                  acceptance: "PENDING",
                  requesterId: users.hassan,
                  creatorId: users.hassan,
                },
              ),
            ]);
          await database.checklistItem.createMany({
            data: [
              {
                taskId: working.id,
                text: "Confirm the names",
                done: true,
                sortKey: "a0",
              },
              {
                taskId: working.id,
                text: "Share the final list",
                sortKey: "a1",
              },
            ],
          });
          await page.setViewportSize({
            width,
            height: width === 375 ? 844 : 1000,
          });
          await freezeDay(page, persona);
          await openDay(page);
          await expect(
            page.locator("[data-my-day] > header time"),
          ).toHaveAttribute("datetime", fixedToday);
          await expect(
            row(section(page, "review"), SEED_IDS.tasks.review),
          ).toBeVisible();
          await expect(row(section(page, "overdue"), overdue.id)).toBeVisible();
          const todayRows = section(page, "today").locator("li[data-task-id]");
          await expect(todayRows.first()).toHaveAttribute(
            "data-task-id",
            working.id,
          );
          await expect(row(section(page, "today"), ready.id)).toBeVisible();
          await expect(row(section(page, "week"), upcoming.id)).toBeVisible();
          await expect(row(section(page, "waiting"), waiting.id)).toBeHidden();
          await expect(row(section(page, "done"), done.id)).toBeHidden();
          const glance = page
            .locator("aside")
            .filter({ hasText: messages.MyDay.glance });
          if (width === 1440) {
            await expect(glance).toBeVisible();
            await expect(
              glance.getByText(inbox.title, { exact: true }),
            ).toBeVisible();
          } else await expect(glance).toBeHidden();
          const order = [
            "review",
            "overdue",
            "today",
            "week",
            "waiting",
            "done",
          ].map((name) => `my-day-${name}-heading`);
          const sections = page.locator(
            order.map((id) => `section[aria-labelledby="${id}"]`).join(","),
          );
          await expect
            .poll(() =>
              sections.evaluateAll((elements) =>
                elements.map((element) =>
                  element.getAttribute("aria-labelledby"),
                ),
              ),
            )
            .toEqual(order);
          const html = page.locator("html");
          await expect(html).toHaveAttribute("lang", locale);
          await expect(html).toHaveAttribute(
            "dir",
            locale === "ar" ? "rtl" : "ltr",
          );
          await expect(html).toHaveAttribute("data-theme", theme.toLowerCase());
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          const violations = (await new AxeBuilder({ page }).analyze())
            .violations;
          expect(
            violations.filter(
              ({ impact }) => impact === "serious" || impact === "critical",
            ),
          ).toEqual([]);
          await expect(page).toHaveScreenshot(
            `my-day-${locale}-${theme.toLowerCase()}-${width}.png`,
            {
              animations: "disabled",
              maxDiffPixelRatio: 0.015,
            },
          );
        });
      }
    }
  }
});
