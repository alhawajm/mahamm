import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { User } from "../../src/generated/prisma/client";
import { systemClock } from "../../src/lib/clock";
import {
  addCalendarDays,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("J6");
const prefix = `j06-${randomUUID()}-`;
const users = SEED_IDS.users;
const instant = new Date(SEED_REFERENCE_ISO);
const preferences = {
  id: true,
  locale: true,
  theme: true,
  updatedAt: true,
} as const;
let original: Pick<User, keyof typeof preferences>[] = [];

const ready = (page: Page) => page.locator("[data-task-detail]");
const namedButton = (within: Locator, name: string) =>
  within.getByRole("button", { name, exact: true });

async function auditReviewDialog(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

async function write(page: Page, path: string, button: Locator) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (result) =>
        result.request().method() === "POST" &&
        new URL(result.url()).pathname === path,
      { timeout: 10_000 },
    ),
    button.click(),
  ]);
  expect(response.status()).toBe(200);
}

test.describe("J6 review loop", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    await seedDatabase(database);
    original = await database.user.findMany({
      where: { id: { in: [users.sara, users.layla] } },
      select: preferences,
    });
    const context = await browser.newContext({ baseURL: fixtureOrigin });
    try {
      await signInTaskPersona(context.request, "sara");
      const [page, detail, status] = await Promise.all([
        context.request.get(`/tasks/${SEED_IDS.tasks.review}`),
        context.request.get(`/api/tasks/${SEED_IDS.tasks.review}/detail`),
        context.request.post(`/api/tasks/${prefix}missing/status`, {
          headers: { Origin: fixtureOrigin },
          data: { action: "START" },
        }),
      ])
        .then((results) => results.map((result) => result.status()))
        .catch(() => {
          throw new Error("Could not warm the isolated J6 routes.");
        });
      expect([page, detail, status]).toEqual([200, 200, 404]);
    } finally {
      await context.close();
    }
  });

  test.afterEach(async () => {
    await database.notification.deleteMany({
      where: { taskId: { startsWith: prefix } },
    });
    await database.task.deleteMany({ where: { id: { startsWith: prefix } } });
  });

  test.afterAll(async () => {
    try {
      for (const { id, ...data } of original)
        await database.user.update({ where: { id }, data });
    } finally {
      await database.$disconnect();
    }
  });

  for (const locale of ["en", "ar"] as const) {
    const messages = locale === "ar" ? ar : en;
    const action = messages.MyDay.action;
    test(`${locale}: chosen reviewer returns work, then approves the revised task`, async ({
      browser,
      context,
      page,
    }) => {
      const title =
        locale === "ar"
          ? "تأكيد تصميم لوحة الرعاة"
          : "Confirm the sponsor artwork";
      const reviewNote =
        locale === "ar"
          ? "**يرجى تكبير الشعار** ثم إرسال المسودة مجددًا."
          : "**Enlarge the logo** and send the draft again.";
      const dueDate = calendarDateToStorage(
        addCalendarDays(todayInBusinessTz(systemClock.now()), 2),
      );
      const fixture = await database.task.create({
        data: {
          id: `${prefix}${randomUUID()}`,
          title,
          ownerId: users.sara,
          creatorId: users.sara,
          requesterId: users.layla,
          dueDate,
          status: "IN_PROGRESS",
          startedAt: instant,
          createdAt: instant,
          lastActivityAt: instant,
        },
        select: { id: true },
      });
      const taskPath = `/tasks/${fixture.id}`;
      const api = `/api${taskPath}/status`;
      await database.user.updateMany({
        where: { id: { in: [users.sara, users.layla] } },
        data: { locale, theme: "LIGHT" },
      });
      await signInTaskPersona(context.request, "sara");
      await page.setViewportSize({ width: 1440, height: 1000 });
      expect((await page.goto(taskPath))?.status()).toBe(200);
      const ownerDetail = ready(page);
      await expect(
        ownerDetail.getByRole("heading", {
          name: title,
          level: 1,
          exact: true,
        }),
      ).toBeVisible();

      async function requestReview({ audit = false } = {}) {
        await ownerDetail
          .getByRole("button", { name: messages.Ui.status.menu })
          .click();
        await page
          .getByRole("menuitem", { name: action.SEND_FOR_REVIEW, exact: true })
          .click();
        const form = page.getByRole("dialog", {
          name: action.SEND_FOR_REVIEW,
          exact: true,
        });
        await expect(
          form.getByRole("combobox", { name: messages.MyDay.dialogs.reviewer }),
        ).toContainText(locale === "ar" ? "ليلى" : "Layla");
        if (audit) await auditReviewDialog(page);
        await write(page, api, namedButton(form, action.SEND_FOR_REVIEW));
        await expect(form).toHaveCount(0);
        expect(
          await database.task.count({
            where: {
              id: fixture.id,
              status: "IN_REVIEW",
              reviewerId: users.layla,
            },
          }),
        ).toBe(1);
      }

      await requestReview({ audit: true });
      await expect(namedButton(ownerDetail, action.APPROVE)).toHaveCount(0);
      await expect(namedButton(ownerDetail, action.RETURN)).toHaveCount(0);
      const denied = await Promise.all([
        context.request.post(api, {
          headers: { Origin: fixtureOrigin },
          data: { action: "APPROVE" },
        }),
        context.request.post(api, {
          headers: { Origin: fixtureOrigin },
          data: { action: "RETURN", comment: "Owner cannot return" },
        }),
      ]);
      expect(denied.map((response) => response.status())).toEqual([403, 403]);

      const reviewer = await browser.newContext({
        baseURL: fixtureOrigin,
        viewport:
          locale === "ar"
            ? { width: 375, height: 844 }
            : { width: 1440, height: 1000 },
      });
      try {
        await signInTaskPersona(reviewer.request, "layla");
        const reviewPage = await reviewer.newPage();
        await reviewPage.goto("/");
        const reviewList = reviewPage.getByRole("region", {
          name: messages.MyDay.review,
          exact: true,
        });
        await reviewList
          .getByRole("link", { name: title, exact: true })
          .click();
        await expect(reviewPage).toHaveURL(fixtureOrigin + taskPath);
        const reviewDetail = ready(reviewPage);
        await namedButton(reviewDetail, action.RETURN).click();
        const returned = reviewPage.getByRole("dialog", {
          name: action.RETURN,
          exact: true,
        });
        const submit = namedButton(returned, action.RETURN);
        await expect(submit).toBeDisabled();
        await auditReviewDialog(reviewPage);
        await returned
          .getByRole("textbox", {
            name: messages.MyDay.dialogs.changes,
            exact: true,
          })
          .fill(reviewNote);
        await write(reviewPage, api, submit);
        await expect(returned).toHaveCount(0);
        expect(
          await database.task.count({
            where: { id: fixture.id, status: "IN_PROGRESS" },
          }),
        ).toBe(1);
        expect(
          await database.comment.count({
            where: {
              taskId: fixture.id,
              authorId: users.layla,
              body: reviewNote,
            },
          }),
        ).toBe(1);

        await page.reload();
        const activity = ownerDetail.getByRole("region", {
          name: messages.TaskDetail.activity.title,
          exact: true,
        });
        await expect(
          activity.getByRole("article").locator("strong"),
        ).toHaveText(
          locale === "ar" ? "يرجى تكبير الشعار" : "Enlarge the logo",
        );
        await requestReview();
        await reviewPage.reload();
        await write(reviewPage, api, namedButton(reviewDetail, action.APPROVE));
        await expect(reviewDetail.locator('[data-tone="done"]')).toBeVisible();
        expect(
          await database.task.count({
            where: {
              id: fixture.id,
              status: "DONE",
              reviewerId: users.layla,
              completedAt: { not: null },
            },
          }),
        ).toBe(1);
      } finally {
        await reviewer.close();
      }
    });
  }
});
