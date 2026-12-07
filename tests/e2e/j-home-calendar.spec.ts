import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator } from "@playwright/test";
import { createTranslator } from "next-intl";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import { taskCalendarSchema } from "../../src/lib/task-calendar";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  browserTaskDatabase,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("Home and Calendar");
const instant = new Date(SEED_REFERENCE_ISO);
const todayDate = "2026-10-28";
const initialMonth = "2026-10";
const futureDate = "2027-01-18";
const emptyDate = "2027-01-19";
const fixturePrefix = "home-calendar-";

test.beforeAll(async () => {
  test.setTimeout(180_000);
  await seedDatabase(database);
  await database.task.deleteMany({
    where: { id: { startsWith: fixturePrefix } },
  });
});
test.afterAll(() => database.$disconnect());

for (const { locale, theme, width, persona } of [
  { locale: "en", theme: "LIGHT", width: 1440, persona: "mohamed" },
  { locale: "ar", theme: "DARK", width: 375, persona: "ali" },
] as const) {
  test(`${locale}: opens a January task from Home through Calendar`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const copy = locale === "ar" ? ar : en;
    const countLabel = createTranslator({
      locale,
      messages: copy.TaskCalendar,
    });
    const phone = width === 375;
    const ownerId = SEED_IDS.users[persona];
    const preferences = await database.user.findUniqueOrThrow({
      where: { id: ownerId },
      select: { locale: true, theme: true, updatedAt: true },
    });
    const prefix = `${fixturePrefix}${randomUUID()}`;
    const dueToday = {
      id: `${prefix}-today`,
      title: phone ? "إعداد ملخص اليوم" : "Prepare today's brief",
    };
    const future = {
      id: `${prefix}-future`,
      title: phone ? "تجهيز اجتماع يناير" : "Prepare the January meeting",
    };
    const privateTask = {
      id: `${prefix}-private`,
      title: phone ? "ملاحظات شخصية لزميلة" : "A teammate's personal notes",
    };
    const fixtures = [
      {
        ...dueToday,
        ownerId,
        date: todayDate,
        status: "TODO",
        isPrivate: false,
      },
      {
        ...future,
        ownerId,
        date: futureDate,
        status: "IN_PROGRESS",
        isPrivate: false,
      },
      {
        ...privateTask,
        ownerId: SEED_IDS.users.layla,
        date: futureDate,
        status: "TODO",
        isPrivate: true,
      },
    ] as const;
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: phone ? 844 : 1000 },
      hasTouch: phone,
      extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
    });
    const activate = (control: Locator) =>
      phone ? control.tap() : control.press("Enter");

    try {
      await database.user.update({
        where: { id: ownerId },
        data: { locale, theme },
      });
      await database.task.createMany({
        data: fixtures.map(({ date, ...task }) => ({
          ...task,
          acceptance: "ACCEPTED",
          dueDate: calendarDateToStorage(date),
          creatorId: task.ownerId,
          requesterId: task.ownerId,
          createdAt: instant,
          updatedAt: instant,
          lastActivityAt: instant,
        })),
      });
      await signInTaskPersona(context.request, persona);
      const page = await context.newPage();
      await page.clock.install({ time: instant });

      expect((await page.goto("/"))?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        phone ? "rtl" : "ltr",
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        theme.toLowerCase(),
      );

      const main = page.getByRole("main");
      const navigation = page.getByRole("navigation", {
        name: copy.Shell.navigationLabel,
        exact: true,
      });
      const homeLink = navigation.getByRole("link", {
        name: copy.Shell.home,
        exact: true,
      });
      const calendarLink = navigation.getByRole("link", {
        name: copy.Shell.calendar,
        exact: true,
      });
      await expect(navigation.getByRole("link").first()).toHaveAttribute(
        "href",
        "/",
      );
      await expect(homeLink).toHaveAttribute("aria-current", "page");
      await expect(
        main.getByRole("heading", {
          name: copy.Home.title,
          level: 1,
          exact: true,
        }),
      ).toBeVisible();
      const summary = main.getByRole("list", {
        name: copy.Home.summary,
        exact: true,
      });
      await expect(
        summary.getByText(copy.Home.today, { exact: true }),
      ).toBeVisible();
      await expect(
        summary.locator('a[href="#my-day-today-heading"] strong'),
      ).toHaveText(/^[1-9]\d*$/u);
      await expect(
        main.getByRole("heading", {
          name: copy.MyDay.title,
          level: 2,
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        main.locator(`[data-task-id="${dueToday.id}"]`),
      ).toBeVisible();
      await expect(
        main.locator(`#my-day-today-rows [data-task-id="${future.id}"]`),
      ).toBeVisible();
      await expect(
        main.getByRole("link", { name: copy.MyDay.allTasks, exact: true }),
      ).toHaveAttribute("href", "/my-tasks");
      await expect(
        main.getByRole("link", { name: copy.Shell.review, exact: true }),
      ).toHaveAttribute("href", "/review");
      await expect(
        main.getByRole("link", { name: copy.Home.teamOverview, exact: true }),
      ).toHaveCount(persona === "mohamed" ? 1 : 0);

      async function openMonth(control: Locator, month: string) {
        const [response] = await Promise.all([
          page.waitForResponse(
            (reply) => {
              const url = new URL(reply.url());
              return (
                reply.request().method() === "GET" &&
                url.pathname === "/api/calendar" &&
                url.searchParams.get("month") === month
              );
            },
            { timeout: 45_000 },
          ),
          activate(control),
        ]);
        expect(response.status()).toBe(200);
        return taskCalendarSchema.parse(await response.json());
      }

      const firstMonth = await openMonth(calendarLink, initialMonth);
      expect(firstMonth).toMatchObject({
        actorId: ownerId,
        today: todayDate,
        month: initialMonth,
      });
      await expect(page).toHaveURL(/\/calendar$/u);
      await expect(calendarLink).toHaveAttribute("aria-current", "page");
      await expect(
        main.getByRole("heading", {
          name: copy.TaskCalendar.title,
          level: 1,
          exact: true,
        }),
      ).toBeVisible();
      const calendar = main.getByRole("region", {
        name: copy.TaskCalendar.monthNavigation,
        exact: true,
      });
      const agenda = main.locator(
        'section[aria-labelledby="calendar-agenda-heading"]',
      );
      const selectedDate = agenda.locator("h2 time");
      const todayButton = main.getByRole("button", {
        name: copy.Ui.date.today,
        exact: true,
      });
      const day = (date: string) => calendar.locator(`[data-day="${date}"]`);
      await expect(selectedDate).toHaveAttribute("datetime", todayDate);
      await expect(day(todayDate)).toHaveAttribute("aria-selected", "true");
      await expect(todayButton).toBeDisabled();
      await expect(
        agenda.getByRole("link", { name: dueToday.title, exact: true }),
      ).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(
        violations.filter(
          ({ impact }) => impact === "critical" || impact === "serious",
        ),
      ).toEqual([]);

      const nextMonth = calendar.getByRole("button", {
        name: copy.Ui.date.nextMonth,
        exact: true,
      });
      await openMonth(nextMonth, "2026-11");
      await expect(todayButton).toBeEnabled();
      await activate(todayButton);
      await expect(selectedDate).toHaveAttribute("datetime", todayDate);
      await expect(todayButton).toBeDisabled();

      await activate(nextMonth);
      await expect(selectedDate).toHaveAttribute("datetime", "2026-11-01");
      await openMonth(nextMonth, "2026-12");
      const january = await openMonth(nextMonth, "2027-01");
      expect(
        january.tasks.filter(({ dueDate }) => dueDate === futureDate),
      ).toEqual([
        expect.objectContaining({
          id: future.id,
          title: future.title,
          status: "IN_PROGRESS",
        }),
      ]);

      await activate(day(emptyDate).getByRole("button"));
      await expect(selectedDate).toHaveAttribute("datetime", emptyDate);
      await expect(
        agenda.getByText(copy.TaskCalendar.empty, { exact: true }),
      ).toBeVisible();
      const futureDay = day(futureDate).getByRole("button");
      await expect(futureDay).toHaveAccessibleName(
        new RegExp(
          ` · ${countLabel("taskCount", { count: 1, number: "1" })}$`,
          "u",
        ),
      );
      await activate(futureDay);
      await expect(day(futureDate)).toHaveAttribute("aria-selected", "true");
      await expect(selectedDate).toHaveAttribute("datetime", futureDate);
      await expect(
        agenda.getByRole("link", { name: privateTask.title, exact: true }),
      ).toHaveCount(0);
      const futureLink = agenda.getByRole("link", {
        name: future.title,
        exact: true,
      });
      await expect(futureLink).toHaveAttribute(
        "aria-labelledby",
        `calendar-task-title-${future.id}`,
      );
      await expect(futureLink).toHaveAccessibleDescription(
        copy.Ui.status.IN_PROGRESS,
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);

      await activate(futureLink);
      await expect(page).toHaveURL(new RegExp(`/tasks/${future.id}$`, "u"), {
        timeout: 25_000,
      });
      await expect(
        page.locator("[data-task-detail]").getByRole("heading", {
          name: future.title,
          exact: true,
        }),
      ).toBeVisible({ timeout: 20_000 });
    } finally {
      try {
        await context.close();
      } finally {
        await database.task.deleteMany({
          where: { id: { startsWith: prefix } },
        });
        await database.user.update({
          where: { id: ownerId },
          data: preferences,
        });
      }
    }
  });
}
