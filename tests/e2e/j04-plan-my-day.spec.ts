import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import type { User } from "../../src/generated/prisma/client";
import {
  dayPlanContextSchema,
  dayPlanInputSchema,
} from "../../src/lib/day-plan";
import { taskDtoSchema } from "../../src/lib/tasks";
import {
  addCalendarDays,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin as origin,
  signInTaskPersona as signIn,
} from "../helpers/task-detail-browser";

const prefix = `j04-${randomUUID()}-`;
const endpoint = "/api/day-plan";
const clockHeader = "x-mahamm-test-now";
const database = browserTaskDatabase("J4");
const users = SEED_IDS.users;
const memberMorning = new Date("2026-10-27T07:00:00.000Z");
const managerMorning = new Date("2026-10-20T07:00:00.000Z");
const preferenceSelect = {
  id: true,
  locale: true,
  theme: true,
  updatedAt: true,
} as const;
let originalPreferences: Pick<User, keyof typeof preferenceSelect>[] = [];

type Locale = "en" | "ar";
type Persona = "ali" | "layla";

function task(
  title: string,
  owner: Persona,
  now: Date,
  dueDate: string,
  isPrivate = false,
) {
  const createdAt = new Date(now.getTime() - 3 * 86_400_000);
  return database.task.create({
    data: {
      id: `${prefix}${randomUUID()}`,
      title,
      ownerId: users[owner],
      requesterId: users[owner],
      creatorId: users[owner],
      acceptance: "ACCEPTED",
      dueDate: calendarDateToStorage(dueDate),
      isPrivate,
      createdAt,
      updatedAt: createdAt,
      lastActivityAt: createdAt,
    },
    select: { id: true, title: true, dueDate: true },
  });
}

function button(scope: Locator | Page, name: string) {
  return scope.getByRole("button", { name, exact: true });
}

function row(scope: Locator | Page, id: string) {
  return scope.locator(`[data-task-id="${id}"]`);
}

function daySection(page: Page, key: "today" | "overdue") {
  return page.locator(`section[aria-labelledby="my-day-${key}-heading"]`);
}

function overdueRow(dialog: Locator, id: string) {
  return dialog.locator(`[data-plan-task-id="${id}"]`);
}

async function setSession(
  context: BrowserContext,
  persona: Persona,
  locale: Locale,
  theme: "LIGHT" | "DARK",
) {
  await database.user.update({
    where: { id: users[persona] },
    data: { locale, theme },
  });
  await signIn(context.request, persona);
}

async function openDay(page: Page, now: Date) {
  await page.setExtraHTTPHeaders({ [clockHeader]: now.toISOString() });
  await page.clock.setFixedTime(now);
  expect((await page.goto("/"))?.status()).toBe(200);
  await expect(page.locator("[data-my-day] > header time")).toHaveAttribute(
    "datetime",
    todayInBusinessTz(now),
  );
}

function responseFor(page: Page, path: string, method: "GET" | "POST") {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
    { timeout: 10_000 },
  );
}

function planCount(actor: Persona, date: string) {
  return database.dayPlan.count({
    where: { userId: users[actor], date: calendarDateToStorage(date) },
  });
}

async function taskState(ids: string[]) {
  return database.task.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      dueDate: true,
      plannedDate: true,
      status: true,
      ownerId: true,
      dropReason: true,
    },
    orderBy: { id: "asc" },
  });
}

test.describe("J4 plan the day", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000); // Cold development compilation is setup.
    await seedDatabase(database);
    originalPreferences = await database.user.findMany({
      where: { id: { in: [users.ali, users.layla] } },
      select: preferenceSelect,
    });
    const context = await browser.newContext({ baseURL: origin });
    try {
      await signIn(context.request, "ali");
      const warmPage = await context.newPage();
      await openDay(warmPage, memberMorning);
      const headers = {
        Origin: origin,
        [clockHeader]: memberMorning.toISOString(),
      };
      const statuses = await Promise.all([
        context.request.get(endpoint, { headers }),
        context.request.post(endpoint, { headers, data: {} }),
        context.request.get("/api/capture/context", { headers }),
        context.request.post("/api/tasks", { headers, data: {} }),
      ])
        .then((responses) => responses.map((response) => response.status()))
        .catch(() => {
          throw new Error("Could not warm the isolated J4 routes.");
        });
      expect(statuses).toEqual([200, 400, 200, 400]);
    } finally {
      await context.close();
    }
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await database.dayPlan.deleteMany({
      where: {
        OR: [
          {
            userId: users.ali,
            date: calendarDateToStorage(todayInBusinessTz(memberMorning)),
          },
          {
            userId: users.layla,
            date: calendarDateToStorage(todayInBusinessTz(managerMorning)),
          },
        ],
      },
    });
    // Only J4-owned fixtures are removed. Activity remains append-only.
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
    const t = messages.DayPlan;
    const prompt = (page: Page) => button(page, t.card.title);
    const sheet = (page: Page) =>
      page.getByRole("dialog", { name: t.title, exact: true });

    test(`${locale}: planning appears in the working morning and skipping leaves My Day usable`, async ({
      context,
      page,
    }) => {
      const today = todayInBusinessTz(memberMorning);
      const due = await task("Check the agenda", "ali", memberMorning, today);
      await setSession(context, "ali", locale, "LIGHT");
      await page.setViewportSize(
        locale === "ar"
          ? { width: 375, height: 844 }
          : { width: 1440, height: 1000 },
      );
      const nearNoon = new Date("2026-10-27T08:58:00.000Z");
      await page.clock.install({ time: nearNoon });
      await openDay(page, nearNoon);
      const todayTask = row(daySection(page, "today"), due.id);
      await expect(todayTask).toBeVisible();
      await expect(prompt(page)).toBeVisible();
      await prompt(page).press("Enter");
      await expect(sheet(page)).toBeVisible();
      await expect(
        sheet(page).locator('[data-day-plan-step="today"]'),
      ).toBeVisible();
      await page.keyboard.press("Tab");
      expect(
        await sheet(page).evaluate((element) =>
          element.contains(document.activeElement),
        ),
      ).toBe(true);
      await page.keyboard.press("Escape");
      await expect(sheet(page)).toHaveCount(0);
      await expect(prompt(page)).toBeFocused();
      await expect(todayTask).toBeVisible();
      expect(await planCount("ali", today)).toBe(0);

      await page.clock.fastForward(120_000);
      await expect(prompt(page)).toHaveCount(0);
      await expect(todayTask).toBeVisible();
      await openDay(page, new Date("2026-10-27T09:00:00.000Z"));
      await expect(prompt(page)).toHaveCount(0);
      await expect(todayTask).toBeVisible();
      await openDay(page, new Date("2026-10-30T07:00:00.000Z"));
      await expect(prompt(page)).toHaveCount(0);
      await openDay(page, new Date("2026-12-16T07:00:00.000Z"));
      await expect(prompt(page)).toHaveCount(0);
    });

    test(`${locale}: overdue choices and inline capture survive a failed Start without partial writes`, async ({
      context,
      page,
    }) => {
      const today = todayInBusinessTz(memberMorning);
      const past = addCalendarDays(today, -1);
      const tomorrow = addCalendarDays(today, 1);
      const [keep, move, drop, suggested, outsider] = await Promise.all([
        task("Confirm event seating", "ali", memberMorning, past),
        task("Review the budget", "ali", memberMorning, past),
        task("Retired invitation draft", "ali", memberMorning, past),
        task("Check the sponsor list", "ali", memberMorning, tomorrow),
        task("Unshared work fixture", "layla", memberMorning, past, true),
      ]);
      const stagedIds = [keep.id, move.id, drop.id, suggested.id, outsider.id];
      const before = await taskState(stagedIds);
      await setSession(context, "ali", locale, "DARK");
      await page.setViewportSize(
        locale === "ar"
          ? { width: 1440, height: 1000 }
          : { width: 375, height: 844 },
      );
      await openDay(page, memberMorning);
      const [loaded] = await Promise.all([
        responseFor(page, endpoint, "GET"),
        prompt(page).click(),
      ]);
      expect(loaded.status()).toBe(200);
      const { overdue: overdueTasks, suggestions } = dayPlanContextSchema.parse(
        await loaded.json(),
      );
      expect(
        [...overdueTasks, ...suggestions].some(({ id }) => id === outsider.id),
      ).toBe(false);
      const dialog = sheet(page);
      const overdue = dialog.locator('[data-day-plan-step="overdue"]');
      await expect(overdue).toBeVisible();
      await expect(overdueRow(overdue, outsider.id)).toHaveCount(0);

      const next = button(overdue, t.next);
      await expect(next).toBeDisabled();
      await button(overdueRow(overdue, keep.id), t.choice.TODAY).press("Enter");
      await expect(
        overdueRow(overdue, keep.id).locator("time[datetime]").first(),
      ).toHaveAttribute("datetime", past);

      await button(overdueRow(overdue, move.id), t.more).click();
      await expect(
        page.getByRole("menuitem", { name: t.choice.HAND_OVER, exact: true }),
      ).toHaveCount(0);
      await page
        .getByRole("menuitem", { name: t.choice.NEW_DATE, exact: true })
        .click();
      await overdueRow(overdue, move.id)
        .getByRole("button", { name: t.choice.NEW_DATE })
        .click();
      await button(page, messages.Ui.date.tomorrow).click();

      await button(overdueRow(overdue, drop.id), t.more).click();
      await page
        .getByRole("menuitem", { name: t.choice.DROP, exact: true })
        .click();
      const reason =
        locale === "ar"
          ? "لم تعد المسودة مطلوبة"
          : "The current invitation is already approved";
      await overdueRow(overdue, drop.id)
        .getByRole("textbox", { name: t.dropReason })
        .fill(reason);
      await button(overdueRow(overdue, drop.id), t.apply).click();
      await expect(
        button(overdueRow(overdue, drop.id), t.change),
      ).toBeFocused();

      expect(await taskState(stagedIds)).toEqual(before);
      expect(await planCount("ali", today)).toBe(0);
      await expect(next).toBeEnabled();
      await next.press("Enter");
      const pick = dialog.locator('[data-day-plan-step="today"]');
      await expect(pick).toBeVisible();
      await expect(overdueRow(pick, keep.id)).toHaveAttribute(
        "data-included",
        /.*/,
      );
      await expect(
        pick.getByText(t.usuallyFinish.split("{count}")[0], { exact: false }),
      ).toBeVisible();
      await expect(overdueRow(pick, outsider.id)).toHaveCount(0);
      const selection = pick.getByRole("checkbox", {
        name: suggested.title,
        exact: true,
      });
      await selection.check();

      await button(pick, t.addAnother).press("Enter");
      const title = `${prefix}${locale === "ar" ? "مراجعة بطاقات الضيوف" : "Review guest badges"}`;
      await pick
        .getByRole("combobox", {
          name: messages.Capture.inputLabel,
          exact: true,
        })
        .fill(`${title} ${locale === "ar" ? "غدًا" : "tomorrow"}`);
      const [created] = await Promise.all([
        responseFor(page, "/api/tasks", "POST"),
        button(pick, messages.Capture.add).click(),
      ]);
      expect(created.status()).toBe(201);
      const captured = taskDtoSchema.parse(await created.json());
      expect(captured.dueDate).toBe(tomorrow);
      const capturedSelection = pick.getByRole("checkbox", {
        name: captured.title,
        exact: true,
      });
      await capturedSelection.check();
      const capturedBefore = await taskState([captured.id]);
      const axe = await new AxeBuilder({ page })
        .include("[data-day-plan]")
        .analyze();
      expect(
        axe.violations.filter(
          ({ impact }) => impact === "serious" || impact === "critical",
        ),
      ).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);

      await page.route(`**${endpoint}`, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        await route.fulfill({
          status: 503,
          json: {
            error: {
              code: "UNAVAILABLE",
              messageKey: "TaskErrors.unavailable",
            },
          },
        });
      });
      const start = button(pick, t.start);
      const [failed] = await Promise.all([
        responseFor(page, endpoint, "POST"),
        start.press("Enter"),
      ]);
      expect(failed.status()).toBe(503);
      await expect(
        dialog.getByText(t.couldNotSave, { exact: true }),
      ).toBeVisible();
      await expect(selection).toBeChecked();
      await expect(capturedSelection).toBeChecked();
      expect(await taskState(stagedIds)).toEqual(before);
      expect(await taskState([captured.id])).toEqual(capturedBefore);
      expect(await planCount("ali", today)).toBe(0);

      await page.unroute(`**${endpoint}`);
      const [saved] = await Promise.all([
        responseFor(page, endpoint, "POST"),
        start.press("Enter"),
      ]);
      expect(saved.status()).toBe(200);
      const draft = (response: typeof saved) =>
        dayPlanInputSchema.parse(response.request().postDataJSON());
      expect(draft(saved)).toEqual(draft(failed));
      await expect(dialog).toHaveCount(0);
      await expect(prompt(page)).toHaveCount(0);
      const plannedDate = calendarDateToStorage(today);
      const stored = await taskState([...stagedIds, captured.id]);
      const state = (id: string) => stored.find((item) => item.id === id);
      expect(state(keep.id)).toMatchObject({
        dueDate: keep.dueDate,
        plannedDate,
      });
      expect(state(move.id)).toMatchObject({
        dueDate: calendarDateToStorage(tomorrow),
        plannedDate: null,
      });
      expect(state(drop.id)).toMatchObject({
        status: "DROPPED",
        dropReason: reason,
        plannedDate: null,
      });
      expect(state(suggested.id)?.plannedDate).toEqual(plannedDate);
      expect(state(captured.id)?.plannedDate).toEqual(plannedDate);
      expect(state(outsider.id)).toEqual(
        before.find(({ id }) => id === outsider.id),
      );
      expect(await planCount("ali", today)).toBe(1);
      await openDay(page, memberMorning);
      await expect(prompt(page)).toHaveCount(0);
      await expect(row(daySection(page, "today"), suggested.id)).toBeVisible();
      const stillOverdue = row(daySection(page, "overdue"), keep.id);
      await expect(
        stillOverdue.getByText(t.plannedToday, { exact: true }),
      ).toBeVisible();
      await expect(stillOverdue.locator("time")).toHaveAttribute(
        "datetime",
        past,
      );
    });

    test(`${locale}: management can hand over a shared task while a private task stays personal`, async ({
      context,
      page,
    }) => {
      const today = todayInBusinessTz(managerMorning);
      const past = addCalendarDays(today, -1);
      const [shared, privateTask] = await Promise.all([
        task("Confirm venue access", "layla", managerMorning, past),
        task("Personal planning fixture", "layla", managerMorning, past, true),
      ]);
      await setSession(context, "layla", locale, "LIGHT");
      await page.setViewportSize(
        locale === "ar"
          ? { width: 375, height: 844 }
          : { width: 1440, height: 1000 },
      );
      await openDay(page, managerMorning);
      await prompt(page).click();
      const dialog = sheet(page);
      const overdue = dialog.locator('[data-day-plan-step="overdue"]');
      const personal = overdueRow(overdue, privateTask.id);
      await button(personal, t.more).click();
      await expect(
        page.getByRole("menuitem", { name: t.choice.HAND_OVER, exact: true }),
      ).toHaveCount(0);
      await page.keyboard.press("Escape");
      await button(personal, t.choice.TODAY).click();

      const delegating = overdueRow(overdue, shared.id);
      await button(delegating, t.more).click();
      await page
        .getByRole("menuitem", { name: t.choice.HAND_OVER, exact: true })
        .click();
      await delegating.getByRole("combobox", { name: t.newOwner }).click();
      await page
        .getByRole("option", {
          name: locale === "ar" ? "علي" : "Ali",
          exact: true,
        })
        .click();
      expect(
        await database.task.count({
          where: { id: shared.id, ownerId: users.layla },
        }),
      ).toBe(1);
      await button(overdue, t.next).click();
      const [saved] = await Promise.all([
        responseFor(page, endpoint, "POST"),
        button(dialog, t.start).click(),
      ]);
      expect(saved.status()).toBe(200);
      await expect(dialog).toHaveCount(0);
      const stored = await taskState([shared.id, privateTask.id]);
      expect(stored.find(({ id }) => id === shared.id)).toMatchObject({
        ownerId: users.ali,
        dueDate: shared.dueDate,
        plannedDate: null,
      });
      expect(stored.find(({ id }) => id === privateTask.id)).toMatchObject({
        ownerId: users.layla,
        plannedDate: calendarDateToStorage(today),
      });
      expect(await planCount("layla", today)).toBe(1);
    });
  }
});
