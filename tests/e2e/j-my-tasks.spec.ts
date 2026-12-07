import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { Prisma, User } from "../../src/generated/prisma/client";
import { systemClock } from "../../src/lib/clock";
import { myTasksActorHeader } from "../../src/lib/my-tasks";
import { calendarDateToStorage, todayInBusinessTz } from "../../src/lib/time";
import {
  browserTaskDatabase,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("All my tasks");
const prefix = `my-tasks-${randomUUID()}-`;
const instant = new Date(SEED_REFERENCE_ISO);
const { sara, layla } = SEED_IDS.users;
const preferenceFields = {
  locale: true,
  theme: true,
  updatedAt: true,
} as const;
let preferences: Pick<User, keyof typeof preferenceFields> | undefined;

const cases = [
  { locale: "en", theme: "LIGHT", width: 1440 },
  { locale: "en", theme: "DARK", width: 375 },
  { locale: "ar", theme: "DARK", width: 1440 },
  { locale: "ar", theme: "LIGHT", width: 375 },
] as const;

function createTask(
  title: string,
  dueDate: string,
  overrides: Partial<Prisma.TaskUncheckedCreateInput> = {},
) {
  return database.task.create({
    data: {
      id: `${prefix}${randomUUID()}`,
      title,
      ownerId: sara,
      creatorId: sara,
      requesterId: sara,
      acceptance: "ACCEPTED",
      dueDate: calendarDateToStorage(dueDate),
      createdAt: instant,
      lastActivityAt: instant,
      ...overrides,
    },
    select: { id: true, title: true },
  });
}

test.describe("All my tasks", () => {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    await seedDatabase(database);
    preferences = await database.user.findUniqueOrThrow({
      where: { id: sara },
      select: preferenceFields,
    });
  });

  test.afterEach(async () => {
    await database.notification.deleteMany({
      where: { taskId: { startsWith: prefix } },
    });
    await database.task.deleteMany({ where: { id: { startsWith: prefix } } });
  });

  test.afterAll(async () => {
    try {
      if (preferences)
        await database.user.update({ where: { id: sara }, data: preferences });
    } finally {
      await database.$disconnect();
    }
  });

  test("the task list API is uncached and bound to the signed-in person", async ({
    context,
  }) => {
    const endpoint = "/api/my-tasks";
    const unauthenticated = await context.request.get(endpoint, {
      headers: { [myTasksActorHeader]: sara },
    });
    expect(unauthenticated.status()).toBe(401);
    expect(unauthenticated.headers()["cache-control"]).toBe("no-store");
    expect(await unauthenticated.json()).toEqual({
      error: {
        code: "UNAUTHENTICATED",
        messageKey: "TaskErrors.unauthenticated",
      },
    });

    await signInTaskPersona(context.request, "sara");
    const missing = await context.request.get(endpoint);
    const mismatched = await context.request.get(endpoint, {
      headers: { [myTasksActorHeader]: layla },
    });
    for (const response of [missing, mismatched]) {
      expect(response.status()).toBe(403);
      expect(response.headers()["cache-control"]).toBe("no-store");
      expect(await response.json()).toEqual({
        error: { code: "FORBIDDEN", messageKey: "TaskErrors.forbidden" },
      });
    }
    const allowed = await context.request.get(endpoint, {
      headers: { [myTasksActorHeader]: sara },
    });
    expect(allowed.status()).toBe(200);
    expect(allowed.headers()["cache-control"]).toBe("no-store");
  });

  for (const { locale, theme, width } of cases) {
    test(`${locale}/${theme}/${width}: finds future work and its latest note by stage`, async ({
      context,
      page,
    }) => {
      const messages = locale === "ar" ? ar : en;
      const labels =
        locale === "ar"
          ? {
              page: "جميع مهامي",
              closed: /^المهام المغلقة/,
              future: "تجهيز موجز الاجتماع القادم",
              ownPrivate: "مراجعة الملاحظات الشخصية",
              colleague: "إرسال عرض زميلتي",
              pending: "طلب جديد لم أقبله",
              done: "إعداد الموجز السابق",
              dropped: "تجربة الجدول القديم",
              older: "الموضوعات قيد التأكيد.",
              latest: "تأكدت الموضوعات، ويمكن تجهيز الموجز.",
              updated: "الموجز جاهز للمراجعة.",
            }
          : {
              page: "All my tasks",
              closed: /^Closed tasks/,
              future: "Prepare next meeting brief",
              ownPrivate: "Review personal notes",
              colleague: "Send my colleague’s proposal",
              pending: "Review a request I haven’t accepted",
              done: "Prepare previous meeting brief",
              dropped: "Try the old meeting schedule",
              older: "The topics are pending confirmation.",
              latest: "The topics are confirmed. The brief can go ahead.",
              updated: "The brief is ready for review.",
            };
      const now = systemClock.now();
      const nextYear = Number(todayInBusinessTz(now).slice(0, 4)) + 1;
      const nextJanuary = `${nextYear}-01-18`;
      const [future, ownPrivate, colleague, pending, done, dropped] =
        await Promise.all([
          createTask(labels.future, nextJanuary, {
            creatorId: layla,
            requesterId: layla,
          }),
          createTask(labels.ownPrivate, nextJanuary, { isPrivate: true }),
          createTask(labels.colleague, nextJanuary, { ownerId: layla }),
          createTask(labels.pending, nextJanuary, {
            acceptance: "PENDING",
            creatorId: layla,
            requesterId: layla,
          }),
          createTask(labels.done, "2026-10-28", {
            status: "DONE",
            completedAt: instant,
          }),
          createTask(labels.dropped, "2026-10-28", {
            status: "DROPPED",
            droppedAt: instant,
            dropReason: "The team agreed to use the new schedule.",
          }),
        ]);
      await database.comment.createMany({
        data: [
          {
            taskId: future.id,
            authorId: layla,
            body: labels.latest,
            createdAt: new Date(now.getTime() - 60_000),
          },
          {
            taskId: future.id,
            authorId: layla,
            body: labels.older,
            createdAt: new Date(now.getTime() - 120_000),
          },
        ],
      });
      await database.user.update({
        where: { id: sara },
        data: { locale, theme },
      });
      await signInTaskPersona(context.request, "sara");
      await page.setViewportSize({ width, height: width === 375 ? 844 : 1000 });
      expect((await page.goto("/"))?.status()).toBe(200);
      const main = page.getByRole("main");
      await expect(main.locator("[data-my-day]")).toBeVisible();
      const upcomingLink = main.getByRole("link", {
        name: messages.Home.upcoming,
      });
      await expect(upcomingLink).toHaveAttribute(
        "href",
        "#my-day-upcoming-heading",
      );
      const upcomingRow = main.locator(
        `#my-day-upcoming-rows [data-task-id="${future.id}"]`,
      );
      await expect(
        upcomingRow.locator(`time[datetime="${nextJanuary}"]`),
      ).toBeVisible();
      const start = upcomingRow.getByRole("button", {
        name: messages.Ui.status.TODO,
        exact: true,
      });
      const [statusResponse] = await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname ===
              `/api/tasks/${future.id}/status` &&
            response.request().method() === "POST",
        ),
        width === 375 ? start.click() : start.press("Enter"),
      ]);
      expect(statusResponse.ok()).toBe(true);
      const working = main.locator(
        `#my-day-today-rows [data-task-id="${future.id}"]`,
      );
      await expect(
        working.locator(`time[datetime="${nextJanuary}"]`),
      ).toBeVisible();
      await expect(upcomingRow).toHaveCount(0);
      expect(
        await database.task.findUniqueOrThrow({
          where: { id: future.id },
          select: { status: true, dueDate: true, plannedDate: true },
        }),
      ).toEqual({
        status: "IN_PROGRESS",
        dueDate: calendarDateToStorage(nextJanuary),
        plannedDate: null,
      });

      await main
        .getByRole("link", { name: labels.page, exact: true })
        .press("Enter");
      await expect(page).toHaveURL(/\/my-tasks$/);
      await expect(
        main.getByRole("heading", { name: labels.page, level: 1, exact: true }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        theme.toLowerCase(),
      );
      const inProgress = main.getByRole("region", {
        name: messages.Ui.status.IN_PROGRESS,
        exact: true,
      });
      const futureRow = inProgress.locator(`[data-task-id="${future.id}"]`);
      const futureLink = futureRow.getByRole("link", {
        name: future.title,
        exact: true,
      });
      await expect(futureLink).toBeVisible();
      const dueDate = futureRow.locator(`time[datetime="${nextJanuary}"]`);
      await expect(dueDate).toBeVisible();
      await expect(dueDate).toContainText(String(nextYear));
      await expect(futureRow.locator("blockquote")).toHaveText(labels.latest);
      await expect(
        futureRow.getByText(labels.older, { exact: true }),
      ).toHaveCount(0);
      await expect(
        main.getByRole("link", { name: ownPrivate.title, exact: true }),
      ).toBeVisible();
      for (const fixture of [colleague, pending])
        await expect(
          main.locator(`[data-task-id="${fixture.id}"]`),
        ).toHaveCount(0);

      const closed = main.locator("summary").filter({ hasText: labels.closed });
      const doneLink = main.getByRole("link", {
        name: done.title,
        exact: true,
      });
      const droppedLink = main.getByRole("link", {
        name: dropped.title,
        exact: true,
      });
      await expect(doneLink).toBeHidden();
      await expect(droppedLink).toBeHidden();
      await closed.press("Enter");
      await expect(doneLink).toBeVisible();
      await expect(droppedLink).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      const { violations } = await new AxeBuilder({ page })
        .include("[data-my-tasks]")
        .analyze();
      expect(violations.map(({ id }) => id)).toEqual([]);

      await futureLink.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/tasks/${future.id}$`), {
        timeout: 20_000,
      });
      const detail = page.locator("[data-task-detail]");
      await expect(
        detail.getByRole("heading", { name: future.title, exact: true }),
      ).toBeVisible();
      const activity = detail.getByRole("region", {
        name: messages.TaskDetail.activity.title,
        exact: true,
      });
      const comment = activity.getByRole("textbox", {
        name: messages.TaskDetail.activity.comment,
      });
      await comment.fill(labels.updated);
      const [posted] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname ===
              `/api/tasks/${future.id}/comments`,
        ),
        activity
          .getByRole("button", {
            name: messages.TaskDetail.activity.post,
            exact: true,
          })
          .click(),
      ]);
      expect(posted.status()).toBe(201);
      await expect(comment).toHaveValue("");
      await page.goBack();
      await expect(page).toHaveURL(/\/my-tasks$/);
      await expect(futureRow.locator("blockquote")).toHaveText(labels.updated);
    });
  }
});
