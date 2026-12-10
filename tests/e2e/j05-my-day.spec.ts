import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type BrowserContext,
  type CDPSession,
  type Locator,
  type Page,
} from "@playwright/test";
import { createTranslator } from "next-intl";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { Prisma, User } from "../../src/generated/prisma/client";
import { fixedClock, systemClock } from "../../src/lib/clock";
import { myDayDecisionRulesHeader, myDayDtoSchema } from "../../src/lib/my-day";
import { taskDtoSchema } from "../../src/lib/tasks";
import {
  addCalendarDays,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../src/lib/time";
import { getMyDay } from "../../src/server/services/my-day";
import {
  browserTaskDatabase,
  fixtureOrigin as origin,
  signInTaskPersona as signIn,
} from "../helpers/task-detail-browser";

const endpoint = "/api/my-day";
const prefix = `j05-${randomUUID()}-`;
const instant = new Date(SEED_REFERENCE_ISO);
const fixedToday = todayInBusinessTz(instant);
const users = SEED_IDS.users;
type Locale = "en" | "ar";
type Persona = "sara" | "layla";
type Theme = "LIGHT" | "DARK";

const database = browserTaskDatabase("J5");
const preferenceSelect = {
  locale: true,
  theme: true,
  updatedAt: true,
} as const;
let originalPreferences: Pick<User, keyof typeof preferenceSelect | "id">[] =
  [];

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

async function waitForVisualAssets(page: Page, locale: Locale) {
  const brand = page.locator("[data-mahamm-brand]:visible");
  await expect(brand).toHaveCount(1);
  const paths = [
    "/brand/mahamm-mark.png",
    `/brand/mahamm-wordmark-${locale}.png`,
  ];
  const masks = await brand.evaluate((element) =>
    [...element.children].map((layer) => getComputedStyle(layer).maskImage),
  );
  expect(masks).toEqual(paths.map((path) => expect.stringContaining(path)));
  const loaded = await page.evaluate(
    async ({ assets, arabic }) => {
      const styles = getComputedStyle(document.documentElement);
      const fontCases = [
        {
          token: "--font-montserrat",
          text: "Mahamm 2026",
          weights: [400, 500, 600],
        },
        ...(arabic
          ? [
              {
                token: "--font-tajawal",
                text: "مهام",
                weights: [400, 500, 700],
              },
            ]
          : []),
      ];
      const [, loadedFaces] = await Promise.all([
        Promise.all(
          assets.map(async (path) => {
            const image = new Image();
            image.src = path;
            await image.decode();
          }),
        ),
        Promise.all(
          fontCases.flatMap(({ token, text, weights }) => {
            const family = styles.getPropertyValue(token).trim();
            return weights.map(async (weight) => {
              const faces = await document.fonts.load(
                `${weight} 16px ${family}`,
                text,
              );
              return faces.some((face) => face.status === "loaded");
            });
          }),
        ),
      ]);
      await document.fonts.ready;
      return loadedFaces;
    },
    { assets: paths, arabic: locale === "ar" },
  );
  expect(loaded).toEqual(Array(locale === "ar" ? 6 : 3).fill(true));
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
  expectedStatus = 200,
) {
  return test.step(`${method} ${pathname}`, async () => {
    const [response] = await Promise.all([
      waitForWrite(page, pathname, method),
      action(),
    ]);
    expect(response.status()).toBe(expectedStatus);
    return response;
  });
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
        context.request.get(`/tasks/${SEED_IDS.tasks.privateSara}`),
        context.request.get(`/api/tasks/${SEED_IDS.tasks.privateSara}/detail`),
        context.request.post(`/api/tasks/${prefix}missing/status`, {
          ...methodOptions,
          data: { action: "START" },
        }),
        context.request.patch(`/api/tasks/${prefix}missing`, {
          ...methodOptions,
          data: { dueDate: fixedToday },
        }),
        context.request.post(`/api/tasks/${prefix}missing/checklist`, {
          ...methodOptions,
          data: { action: "ADD", text: "Warm checklist" },
        }),
        context.request.post(`/api/tasks/${prefix}missing/comments`, {
          ...methodOptions,
          data: { body: "Warm comment" },
        }),
        context.request.post(`/api/tasks/${prefix}missing/block`, {
          ...methodOptions,
          data: { action: "BLOCK", reason: "Warm workflow" },
        }),
        context.request.post("/api/tasks", { ...methodOptions, data: {} }),
      ])
        .then((responses) => responses.map((response) => response.status()))
        .catch(() => {
          throw new Error("Could not warm the isolated J5 routes.");
        });
      expect(statuses).toEqual([200, 200, 200, 404, 404, 404, 404, 404, 400]);
      const [legacyDay, currentDay] = await Promise.all([
        context.request.get(endpoint),
        context.request.get(endpoint, {
          headers: { [myDayDecisionRulesHeader]: "1" },
        }),
      ]);
      const legacySchema = myDayDtoSchema.omit({ decisionRules: true });
      expect(legacySchema.safeParse(await legacyDay.json()).success).toBe(true);
      expect(
        myDayDtoSchema.parse(await currentDay.json()).decisionRules,
      ).toEqual({
        rolloverCount: 3,
        overdueWorkingDays: 5,
      });
      const warmPage = await context.newPage();
      await freezeDay(warmPage, "sara");
      await openDay(warmPage);
      await expect(
        warmPage.locator("[data-my-day] > header time"),
      ).toHaveAttribute("datetime", fixedToday);
      await titleButton(row(warmPage, SEED_IDS.tasks.review)).click();
      await expect(warmPage.locator("[data-task-detail]")).toBeVisible({
        timeout: 30_000,
      });
    } finally {
      await context.close();
    }
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // Clean up only J5-owned tasks. Activity remains append-only.
    await database.notification.deleteMany({
      where: { taskId: { startsWith: prefix } },
    });
    await database.task.deleteMany({
      where: {
        OR: [{ id: { startsWith: prefix } }, { title: { startsWith: prefix } }],
      },
    });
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

    test.describe(`${locale}: Home status before hydration`, () => {
      test.use({
        hasTouch: true,
        isMobile: true,
        viewport: { width: 375, height: 844 },
      });

      for (const cancel of [false, true]) {
        test(
          cancel
            ? "Escape cancels an early keyboard activation"
            : "one early phone tap starts upcoming work",
          async ({ context, page }) => {
            const now = systemClock.now();
            const due = addCalendarDays(todayInBusinessTz(now), 35);
            const initialStatus = cancel ? "IN_PROGRESS" : "TODO";
            const fixture = await task(
              "Prepare next month's event brief",
              "sara",
              due,
              {
                status: initialStatus,
                startedAt: cancel ? now : null,
              },
            );
            const sourceRow = row(
              section(page, cancel ? "today" : "upcoming"),
              fixture.id,
            );
            const trigger = sourceRow.getByRole("button", {
              name: statuses[initialStatus],
              exact: true,
            });
            const statusPath = `/api/tasks/${fixture.id}/status`;
            const scripts = Promise.withResolvers<void>();
            const hydrationErrors: string[] = [];
            const recordHydrationError = (message: string) => {
              if (
                /hydration failed|tree hydrated but some attributes/iu.test(
                  message,
                )
              )
                hydrationErrors.push(message.split("\n")[0]);
            };
            page.on("pageerror", ({ message }) =>
              recordHydrationError(message),
            );
            page.on("console", (message) => {
              if (message.type() === "error")
                recordHydrationError(message.text());
            });
            let statusRequests = 0;
            page.on("request", (request) => {
              if (
                request.method() === "POST" &&
                new URL(request.url()).pathname === statusPath
              )
                statusRequests++;
            });

            await setSession(
              context,
              "sara",
              locale,
              locale === "ar" ? "DARK" : "LIGHT",
            );
            await page.route(
              (url) =>
                url.pathname.startsWith("/_next/static/") &&
                url.pathname.endsWith(".js"),
              async (route) => {
                await scripts.promise;
                await route.continue();
              },
            );

            try {
              await page.goto("/", { waitUntil: "commit" });
              if (cancel) await trigger.press("Enter");
              else await trigger.tap();
              await expect(trigger).toHaveAttribute("aria-busy", "true");
              expect(statusRequests).toBe(0);

              if (cancel) {
                await page.keyboard.press("Escape");
                await expect(trigger).not.toHaveAttribute("aria-busy", "true");
                const read = page.waitForResponse(
                  (reply) =>
                    reply.request().method() === "GET" &&
                    new URL(reply.url()).pathname === endpoint,
                );
                scripts.resolve();
                expect((await read).ok()).toBe(true);
                await expect(trigger).toBeEnabled();
                expect(statusRequests).toBe(0);
              }

              const response = await expectWrite(
                page,
                statusPath,
                "POST",
                async () => {
                  if (cancel) await trigger.tap();
                  else scripts.resolve();
                },
              );
              expect(response.request().postDataJSON()).toMatchObject({
                action: cancel ? "COMPLETE" : "START",
              });
              await expect(sourceRow).toHaveCount(0);
              if (!cancel) {
                const todayRow = row(section(page, "today"), fixture.id);
                const started = todayRow.getByRole("button", {
                  name: statuses.IN_PROGRESS,
                  exact: true,
                });
                await expect(started).toBeVisible();
                await expect(started).not.toHaveAttribute("aria-busy", "true");
                await expect(todayRow.locator("time")).toHaveAttribute(
                  "datetime",
                  due,
                );
              }
              expect(
                await database.task.findUniqueOrThrow({
                  where: { id: fixture.id },
                  select: { status: true, dueDate: true, plannedDate: true },
                }),
              ).toMatchObject({
                status: cancel ? "DONE" : "IN_PROGRESS",
                dueDate: calendarDateToStorage(due),
                plannedDate: null,
              });
              expect(statusRequests).toBe(1);
              expect(hydrationErrors).toEqual([]);
            } finally {
              scripts.resolve();
            }
          },
        );
      }
    });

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
      const secondRow = row(section(page, "today"), second.id);
      const secondTitle = titleButton(secondRow);
      const secondStatus = secondRow.getByRole("button", {
        name: statuses.TODO,
        exact: true,
      });
      const statusPath = `/api/tasks/${first.id}/status`;

      await setSession(context, "sara", locale, "LIGHT");
      await page.setViewportSize({ width: 1440, height: 1000 });
      await openDay(page);
      const workspace = page.getByRole("navigation", {
        name: messages.Home.workspace,
      });
      await expect(workspace).toBeVisible();
      await expect(
        workspace.getByRole("link", { name: messages.Home.teamOverview }),
      ).toHaveCount(0);
      await expect(firstTitle).toBeVisible();
      await expect(firstTitle).toHaveAttribute("href", `/tasks/${first.id}`);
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
      await expect(page).toHaveURL(origin + `/tasks/${first.id}`);
      const detail = page.getByRole("dialog", {
        name: first.title,
        exact: true,
      });
      await expect(detail).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(detail).toHaveCount(0);
      await expect(page).toHaveURL(origin + "/");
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
        // Task links still work during a save. Status menus and task writes wait.
        await expect(secondTitle).toBeEnabled();
        await expect(secondStatus).toBeDisabled();
        const box = await boundsOf(secondStatus);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
          button: "right",
        });
        await expect(page.getByRole("menu")).toHaveCount(0);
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
      await expect(secondStatus).toBeEnabled();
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
          const reply = Promise.withResolvers<void>();
          await page.route(`**${statusPath}`, async (route) => {
            await reply.promise;
            await route.continue();
          });
          const started = waitForWrite(page, statusPath, "POST");
          const scheduledRow = row(page, scheduled.id);
          const scheduledStatus = scheduledRow.getByRole("button", {
            name: statuses.TODO,
            exact: true,
          });
          try {
            await toDo.tap({ timeout: 5_000 });
            await expect(
              row(page, completed.id).getByRole("button", {
                name: statuses.IN_PROGRESS,
                exact: true,
              }),
            ).toBeVisible();
            await expect(scheduledStatus).toBeDisabled();
            await swipe(client, titleButton(scheduledRow), -end);
            await expect(scheduleDialog).toHaveCount(0);
          } finally {
            reply.resolve();
          }
          expect((await started).status()).toBe(200);
          await expect(scheduledStatus).toBeEnabled();
          await page.unroute(`**${statusPath}`);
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

    test(`${locale}: task detail edits, orders checklist items, and keeps the conversation`, async ({
      context,
      page,
    }) => {
      const copy = messages.TaskDetail;
      const due = addCalendarDays(todayInBusinessTz(systemClock.now()), 2);
      const fixture = await task("Prepare the event pack", "sara", due, {
        status: "IN_PROGRESS",
        startedAt: instant,
      });
      const path = `/tasks/${fixture.id}`;
      const api = `/api${path}`;
      await database.checklistItem.create({
        data: { taskId: fixture.id, text: "Check the brief", sortKey: "a0" },
      });
      await setSession(context, "sara", locale, "LIGHT");
      await page.setViewportSize({ width: 1440, height: 1000 });
      expect((await page.goto(path))?.status()).toBe(200);
      const detail = page.locator("[data-task-detail]");
      await expect(detail.getByRole("heading", { level: 1 })).toHaveText(
        fixture.title,
      );

      await detail
        .getByRole("button", { name: copy.editTitle, exact: true })
        .click();
      const title = detail.getByRole("textbox", {
        name: copy.title,
        exact: true,
      });
      await expect(title).toBeFocused();
      await title.fill("Prepare the final event pack");
      await expectWrite(page, api, "PATCH", () =>
        detail.getByRole("button", { name: copy.save, exact: true }).click(),
      );
      await expect(detail.getByRole("heading", { level: 1 })).toHaveText(
        "Prepare the final event pack",
      );

      await detail
        .getByRole("button", { name: copy.editProperties, exact: true })
        .click();
      const properties = page.getByRole("dialog", {
        name: copy.editProperties,
        exact: true,
      });
      await properties
        .getByRole("combobox", { name: copy.priority, exact: true })
        .click();
      await page
        .getByRole("option", { name: copy.priorities.HIGH, exact: true })
        .click();
      await expectWrite(page, api, "PATCH", () =>
        properties
          .getByRole("button", { name: copy.save, exact: true })
          .click(),
      );
      await expect(properties).toHaveCount(0);
      await expect(detail.locator('[data-priority="HIGH"]')).toHaveText(
        copy.priorities.HIGH,
      );

      await detail
        .getByRole("button", { name: copy.addDescription, exact: true })
        .click();
      const description =
        "**Final brief** and *venue notes*\n\n- Read the map\n\n[Schedule](https://example.com/) [Untrusted](javascript:void%280%29)\n\n<img src=x onerror=void(0)>";
      await detail
        .getByRole("textbox", { name: copy.description, exact: true })
        .fill(description);
      await expectWrite(page, api, "PATCH", () =>
        detail.getByRole("button", { name: copy.save, exact: true }).click(),
      );
      await expect(
        detail.locator("strong").filter({ hasText: "Final brief" }),
      ).toBeVisible();
      await expect(
        detail.getByRole("link", { name: "Schedule", exact: true }),
      ).toHaveAttribute("href", "https://example.com/");
      await expect(
        detail.getByRole("link", { name: "Untrusted", exact: true }),
      ).toHaveCount(0);
      await expect(detail.locator('img[src="x"]')).toHaveCount(0);

      const checklist = detail.getByRole("region", {
        name: copy.checklist.title,
        exact: true,
      });
      const items = checklist.getByRole("listitem");
      const brief = checklist.getByRole("checkbox", {
        name: "Check the brief",
        exact: true,
      });
      await expectWrite(page, `${api}/checklist`, "POST", () => brief.click());
      await expect(brief).toBeChecked();
      const itemInput = checklist.getByRole("textbox", {
        name: copy.checklist.newItem,
        exact: true,
      });
      await itemInput.fill("Confirm the venue");
      await test.step("Add a checklist item from the keyboard", async () => {
        await expect(
          checklist.getByRole("button", {
            name: copy.checklist.add,
            exact: true,
          }),
        ).toBeEnabled();
        await expectWrite(page, `${api}/checklist`, "POST", () =>
          itemInput.press("Enter"),
        );
      });
      await expect(items).toHaveText(["Check the brief", "Confirm the venue"]);
      await expect(checklist.getByRole("progressbar")).toHaveAttribute(
        "aria-valuenow",
        "1",
      );
      const handle = checklist.getByRole("button", {
        name: copy.checklist.dragItem.replace("{item}", "Check the brief"),
        exact: true,
      });
      await test.step("Reorder the checklist with the keyboard", async () => {
        const live = checklist.getByRole("status");
        const position = (number: number) =>
          copy.checklist.dragPosition
            .replace("{item}", "Check the brief")
            .replace("{position}", String(number))
            .replace("{count}", "2");
        await expect(handle).toBeEnabled();
        await handle.press("Space");
        await expect(handle).toHaveAttribute("aria-pressed", "true");
        await expect(live).toHaveText(position(1));
        await page.keyboard.press("ArrowDown");
        await expect(live).toHaveText(position(2));
        await expectWrite(page, `${api}/checklist`, "POST", () =>
          page.keyboard.press("Space"),
        );
      });
      await expect(items).toHaveText(["Confirm the venue", "Check the brief"]);
      const firstGrip = items.first().getByRole("button", {
        name: copy.checklist.dragItem.replace("{item}", "Confirm the venue"),
        exact: true,
      });
      await test.step("Reorder the checklist with a pointer drag", async () => {
        await expect(firstGrip).toBeEnabled();
        await firstGrip.scrollIntoViewIfNeeded();
        const from = await firstGrip.boundingBox();
        const to = await items.last().boundingBox();
        if (!from || !to)
          throw new Error("Checklist drag targets have no bounds.");
        const x = from.x + from.width / 2;
        await expectWrite(page, `${api}/checklist`, "POST", async () => {
          await page.mouse.move(x, from.y + from.height / 2);
          await page.mouse.down();
          await page.mouse.move(x, to.y + to.height / 2, { steps: 12 });
          await page.mouse.up();
        });
      });
      await expect(items).toHaveText(["Check the brief", "Confirm the venue"]);
      await checklist
        .getByRole("button", { name: copy.checklist.reorder, exact: true })
        .click();
      await expectWrite(page, `${api}/checklist`, "POST", () =>
        items
          .last()
          .getByRole("button", { name: copy.checklist.moveUp, exact: true })
          .click(),
      );
      await expect(items).toHaveText(["Confirm the venue", "Check the brief"]);

      const layla = locale === "ar" ? "ليلى" : "Layla";
      await detail.getByRole("button", { name: statuses.menu }).click();
      await page
        .getByRole("menuitem", {
          name: messages.MyDay.action.BLOCK,
          exact: true,
        })
        .click();
      const block = page.getByRole("dialog", {
        name: messages.MyDay.action.BLOCK,
        exact: true,
      });
      const reason = block.getByRole("textbox", {
        name: messages.MyDay.dialogs.reason,
        exact: true,
      });
      await reason.fill("Waiting for venue details @Lay");
      await page.getByRole("option", { name: layla, exact: true }).click();
      await expectWrite(page, `${api}/block`, "POST", () =>
        block
          .getByRole("button", {
            name: messages.MyDay.action.BLOCK,
            exact: true,
          })
          .click(),
      );
      await expect(block).toHaveCount(0);
      await expect(detail.locator('[data-tone="blocked"]')).toContainText(
        `Waiting for venue details @${layla}`,
      );
      const blocked = await database.activity.findFirst({
        where: { taskId: fixture.id, type: "BLOCKED" },
        select: { data: true },
      });
      expect(blocked?.data).toMatchObject({ mentionIds: [users.layla] });
      const unblock = detail.getByRole("button", {
        name: messages.MyDay.action.UNBLOCK,
        exact: true,
      });
      await expectWrite(page, `${api}/block`, "POST", () => unblock.click());
      await expect(detail.locator('[data-tone="blocked"]')).toHaveCount(0);

      const activity = detail.getByRole("region", {
        name: copy.activity.title,
        exact: true,
      });
      const comment = activity.getByRole("textbox", {
        name: copy.activity.comment,
        exact: true,
      });
      const post = activity.getByRole("button", {
        name: copy.activity.post,
        exact: true,
      });
      await comment.fill("**Venue confirmed** @Lay");
      await expect(
        page.getByRole("option", { name: layla, exact: true }),
      ).toBeVisible();
      await comment.press("ArrowDown");
      await comment.press("Enter");
      const commentText = `**Venue confirmed** @${layla} `;
      await expect(comment).toHaveValue(commentText);
      await page.route(`**${api}/comments`, (route) =>
        route.fulfill({ status: 503 }),
      );
      await expectWrite(
        page,
        `${api}/comments`,
        "POST",
        () => post.click(),
        503,
      );
      await expect(activity.getByRole("alert")).toHaveText(
        messages.MyDay.couldNotSave,
      );
      await expect(comment).toHaveValue(commentText);
      await page.unroute(`**${api}/comments`);
      await context.setOffline(true);
      try {
        await expect(post).toBeDisabled();
        await expect(comment).toHaveValue(commentText);
      } finally {
        await context.setOffline(false);
      }
      await expectWrite(
        page,
        `${api}/comments`,
        "POST",
        () => post.click(),
        201,
      );
      const commentCard = activity
        .getByRole("article")
        .filter({ hasText: "Venue confirmed" });
      await expect(commentCard.locator("strong")).toHaveText("Venue confirmed");
      await expect(comment).toHaveValue("");
      const event = activity
        .getByRole("listitem")
        .filter({ hasText: copy.activity.events.UNBLOCKED });
      await expect(event).toBeVisible();
      const eventSize = await event.evaluate((element) =>
        parseFloat(getComputedStyle(element).fontSize),
      );
      const commentSize = await commentCard
        .locator("strong")
        .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
      expect(commentSize).toBeGreaterThan(eventSize);
      expect(
        await database.notification.count({
          where: { taskId: fixture.id, userId: users.layla, type: "MENTIONED" },
        }),
      ).toBe(1);

      await expectWrite(page, `${api}/status`, "POST", () =>
        detail
          .getByRole("button", {
            name: messages.MyDay.action.COMPLETE,
            exact: true,
          })
          .click(),
      );
      await expect(detail.locator('[data-tone="done"]')).toBeVisible();
      expect(
        await database.task.count({
          where: { id: fixture.id, status: "DONE" },
        }),
      ).toBe(1);
    });

    test(`${locale}: phone opens full-screen, duplicates with a fresh date, and protects personal work`, async ({
      browser,
      context,
      page,
    }) => {
      const copy = messages.TaskDetail;
      const today = todayInBusinessTz(systemClock.now());
      const due = addCalendarDays(today, 3);
      const fixture = await task("File the signed invitation", "sara", due, {
        isPrivate: true,
        plannedDate: calendarDateToStorage(today),
        description: "Record the signed copy",
      });
      await database.checklistItem.create({
        data: {
          taskId: fixture.id,
          text: "Save the event file",
          done: true,
          sortKey: "a0",
        },
      });
      await setSession(context, "sara", locale, "DARK");
      await page.setViewportSize({ width: 375, height: 844 });
      await openDay(page);
      const title = titleButton(row(page, fixture.id));
      await expect(title).toHaveAttribute("href", `/tasks/${fixture.id}`);
      await title.click();
      await expect(page).toHaveURL(new RegExp(`/tasks/${fixture.id}$`));
      const modal = page.getByRole("dialog", {
        name: fixture.title,
        exact: true,
      });
      await expect(modal).toBeVisible();
      const bounds = await modal.boundingBox();
      expect(bounds && Math.round(bounds.width)).toBe(375);
      await expect(
        modal.getByRole("button", { name: copy.back, exact: true }),
      ).toBeVisible();
      const comment = modal.getByRole("textbox", {
        name: copy.activity.comment,
        exact: true,
      });
      await comment.fill("Personal note @Lay");
      await expect(modal.getByRole("listbox")).toHaveCount(0);
      const forged = await context.request.post(
        `/api/tasks/${fixture.id}/comments`,
        {
          headers: { Origin: origin },
          data: { body: "Personal note", mentionIds: [users.layla] },
        },
      );
      expect(forged.status()).toBe(400);
      expect(
        await database.notification.count({
          where: { taskId: fixture.id, type: "MENTIONED" },
        }),
      ).toBe(0);

      await modal.getByRole("button", { name: copy.more, exact: true }).click();
      await page
        .getByRole("menuitem", { name: copy.duplicate, exact: true })
        .click();
      const draft = page.getByRole("dialog", {
        name: copy.duplicateDraft.title,
        exact: true,
      });
      await expect(draft).toBeVisible();
      const create = draft.getByRole("button", {
        name: copy.duplicateDraft.create,
        exact: true,
      });
      await expect(create).toBeDisabled();
      const duplicateTitle = `${prefix}${locale}-copy`;
      await draft
        .getByRole("textbox", { name: copy.title, exact: true })
        .fill(duplicateTitle);
      await draft
        .getByRole("button", { name: new RegExp(`^${copy.dueDate}`) })
        .click();
      await page
        .getByRole("button", { name: messages.Ui.date.tomorrow, exact: true })
        .click();
      const response = await expectWrite(
        page,
        "/api/tasks",
        "POST",
        () => create.click(),
        201,
      );
      const duplicated = taskDtoSchema.parse(await response.json());
      await expect(draft).toHaveCount(0);
      expect(duplicated).toMatchObject({
        title: duplicateTitle,
        status: "TODO",
        acceptance: "ACCEPTED",
        isPrivate: true,
        dueDate: addCalendarDays(today, 1),
        ownerId: users.sara,
        description: "Record the signed copy",
      });
      expect(
        await database.checklistItem.findMany({
          where: { taskId: duplicated.id },
          select: { text: true, done: true },
        }),
      ).toEqual([{ text: "Save the event file", done: false }]);

      await modal.getByRole("button", { name: copy.back, exact: true }).click();
      await expect(page).toHaveURL(origin + "/");
      const outsider = await browser.newContext({ baseURL: origin });
      try {
        await signIn(outsider.request, "layla");
        const responses = await Promise.all([
          outsider.request.get(`/tasks/${fixture.id}`),
          outsider.request.get(`/tasks/${prefix}missing`),
          outsider.request.get(`/api/tasks/${fixture.id}/detail`),
        ]);
        expect(responses.map((result) => result.status())).toEqual([
          404, 404, 404,
        ]);
      } finally {
        await outsider.close();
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
        rolloverCount: 3,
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
      await expect(
        row(doneSection, done.id).getByText(messages.MyDay.needsDecision, {
          exact: true,
        }),
      ).toHaveCount(0);
    });

    for (const theme of ["LIGHT", "DARK"] as const) {
      for (const width of [375, 1440]) {
        test(`${locale}/${theme}/${width}: task detail appearance and accessibility`, async ({
          context,
          page,
        }) => {
          const title =
            locale === "ar" ? "مراجعة موجز الفعالية" : "Review the event brief";
          const fixture = await task(title, "sara", fixedToday, {
            plannedDate: calendarDateToStorage(fixedToday),
            description:
              locale === "ar"
                ? "راجع **قائمة الضيوف** قبل إرسال الدعوات."
                : "Check the **guest list** before sending the invitations.",
            projectId: SEED_IDS.projects.gala,
          });
          await database.checklistItem.createMany({
            data: [
              {
                taskId: fixture.id,
                text:
                  locale === "ar"
                    ? "تأكيد موعد الفعالية"
                    : "Confirm the event date",
                done: true,
                sortKey: "a0",
              },
              {
                taskId: fixture.id,
                text:
                  locale === "ar"
                    ? "مراجعة أسماء الضيوف"
                    : "Check the guest names",
                sortKey: "a1",
              },
            ],
          });
          await database.activity.create({
            data: {
              taskId: fixture.id,
              actorId: users.sara,
              type: "CREATED",
              createdAt: instant,
            },
          });
          await database.comment.create({
            data: {
              taskId: fixture.id,
              authorId: users.layla,
              createdAt: instant,
              body:
                locale === "ar"
                  ? "تم تأكيد موعد الفعالية."
                  : "The event date is confirmed.",
            },
          });
          await setSession(context, "sara", locale, theme);
          await page.setViewportSize({
            width,
            height: width === 375 ? 844 : 1000,
          });
          if (width === 1440) {
            await freezeDay(page, "sara");
            await openDay(page);
            await expect(
              page.locator("[data-my-day] > header time"),
            ).toHaveAttribute("datetime", fixedToday);
            await titleButton(row(page, fixture.id)).click();
            await expect(
              page.getByRole("dialog", { name: title, exact: true }),
            ).toBeVisible();
          } else {
            expect((await page.goto(`/tasks/${fixture.id}`))?.status()).toBe(
              200,
            );
          }
          const detail = page.locator("[data-task-detail]");
          await expect(detail.getByRole("heading", { level: 1 })).toHaveText(
            title,
          );
          await expect(detail.getByRole("progressbar")).toHaveAttribute(
            "aria-valuenow",
            "1",
          );
          await expect(
            detail
              .getByRole("region", {
                name: messages.TaskDetail.activity.title,
                exact: true,
              })
              .getByRole("article"),
          ).toHaveCount(1);
          const violations = (await new AxeBuilder({ page }).analyze())
            .violations;
          expect(
            violations.filter(
              ({ impact }) => impact === "serious" || impact === "critical",
            ),
          ).toEqual([]);
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          await expect(
            page.locator("nextjs-portal").getByText(/\bIssues?\b/),
          ).toHaveCount(0);
          await waitForVisualAssets(page, locale);
          await expect(page).toHaveScreenshot(
            `task-detail-${locale}-${theme.toLowerCase()}-${width}.png`,
            {
              animations: "disabled",
              maxDiffPixelRatio: 0.015,
            },
          );
        });

        test(`${locale}/${theme}/${width}: My Day order, accessibility and appearance`, async ({
          context,
          page,
        }) => {
          const persona = "layla";
          await setSession(context, persona, locale, theme);
          const [
            working,
            ready,
            overdue,
            upcoming,
            waiting,
            done,
            inbox,
            planned,
          ] = await Promise.all([
            task(
              locale === "ar" ? "تجهيز قائمة الحضور" : "Prepare the guest list",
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
              locale === "ar" ? "تأكيد تفاصيل المكان" : "Confirm venue details",
              persona,
              "2026-10-26",
              {
                rolloverCount: 3,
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
              locale === "ar" ? "تنسيق ملف الرعاة" : "Format the sponsor file",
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
            task(
              locale === "ar" ? "إرسال خريطة المكان" : "Send the venue map",
              persona,
              "2026-10-29",
              { plannedDate: calendarDateToStorage(fixedToday) },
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
          const main = page.getByRole("main");
          await expect(
            main.getByRole("heading", {
              name: messages.Home.title,
              level: 1,
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            main.getByRole("heading", {
              name: messages.MyDay.title,
              level: 2,
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            main.getByRole("link", {
              name: messages.MyDay.allTasks,
              exact: true,
            }),
          ).toHaveAttribute("href", "/my-tasks");
          await expect(
            page.locator("[data-my-day] > header time"),
          ).toHaveAttribute("datetime", fixedToday);
          await expect(page.locator("[data-day-plan-prompt]")).toBeVisible();
          await expect(
            row(section(page, "review"), SEED_IDS.tasks.review),
          ).toBeVisible();
          await expect(row(section(page, "overdue"), overdue.id)).toBeVisible();
          const rolloverRow = row(section(page, "overdue"), overdue.id);
          const translate = createTranslator({ locale, messages });
          await expect(
            rolloverRow.getByTitle(translate("MyDay.rollover", { count: 3 })),
          ).toBeVisible();
          await expect(
            rolloverRow.getByText(messages.MyDay.needsDecision, {
              exact: true,
            }),
          ).toBeVisible();
          const todayRows = section(page, "today").locator("li[data-task-id]");
          await expect(todayRows.first()).toHaveAttribute(
            "data-task-id",
            working.id,
          );
          await expect(row(section(page, "today"), ready.id)).toBeVisible();
          await expect(row(section(page, "today"), planned.id)).toBeVisible();
          await expect(
            row(section(page, "upcoming"), upcoming.id),
          ).toBeVisible();
          await expect(row(section(page, "waiting"), waiting.id)).toBeHidden();
          await expect(row(section(page, "done"), done.id)).toBeHidden();
          const summary = main.getByRole("list", {
            name: messages.Home.summary,
          });
          await expect(summary).toBeVisible();
          for (const [label, group, count] of [
            [messages.Home.today, "today", 3],
            [
              messages.Home.overdue,
              "overdue",
              await section(page, "overdue")
                .locator("li[data-task-id]")
                .count(),
            ],
            [
              messages.Home.toReview,
              "review",
              await section(page, "review").locator("li[data-task-id]").count(),
            ],
            [messages.Home.upcoming, "upcoming", 5],
          ] as const) {
            const tile = summary.getByRole("link", { name: label });
            await expect(tile).toHaveAttribute(
              "href",
              `#my-day-${group}-heading`,
            );
            await expect(
              tile.getByText(String(count), { exact: true }),
            ).toBeVisible();
          }
          const workspace = main.getByRole("navigation", {
            name: messages.Home.workspace,
          });
          await expect(workspace).toBeVisible();
          await expect(
            workspace.getByRole("link", {
              name: messages.Shell.review,
              exact: true,
            }),
          ).toHaveAttribute("href", "/review");
          await expect(
            workspace.getByRole("link", {
              name: messages.Home.teamOverview,
              exact: true,
            }),
          ).toHaveAttribute("href", "/overview");
          await expect(
            main.getByText(inbox.title, { exact: true }),
          ).toHaveCount(0);
          const order = [
            "review",
            "overdue",
            "today",
            "upcoming",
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
          await expect(
            page.locator("nextjs-portal").getByText(/\bIssues?\b/),
          ).toHaveCount(0);
          await waitForVisualAssets(page, locale);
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
