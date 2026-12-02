import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { User } from "../../src/generated/prisma/client";
import { taskRecurrenceSchema } from "../../src/lib/task-recurrence";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  browserTaskDatabase,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("Recurring task browser journey");
const ownerId = SEED_IDS.users.ali;
let preferences: Pick<User, "locale" | "theme"> | undefined;

test.beforeAll(async () => {
  await seedDatabase(database);
  preferences = await database.user.findUniqueOrThrow({
    where: { id: ownerId },
    select: { locale: true, theme: true },
  });
});

test.afterAll(async () => {
  try {
    if (preferences)
      await database.user.update({ where: { id: ownerId }, data: preferences });
  } finally {
    await database.$disconnect();
  }
});

const variants = [
  { locale: "en", theme: "LIGHT", width: 1440, keyboard: true },
  { locale: "ar", theme: "DARK", width: 375, keyboard: false },
  { locale: "en", theme: "DARK", width: 375, keyboard: false },
  { locale: "ar", theme: "LIGHT", width: 1440, keyboard: true },
] as const;

for (const { locale, theme, width, keyboard } of variants) {
  test(`${locale}/${theme}/${width}: set up, change, and stop a weekly repeat`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    const copy = (locale === "ar" ? ar : en).TaskDetail;
    const day = locale === "ar" ? "الأحد" : "Sunday";
    const taskId = randomUUID();
    const path = `/api/tasks/${taskId}/recurrence`;
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 844 },
      hasTouch: !keyboard,
      extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
    });

    try {
      await database.user.update({
        where: { id: ownerId },
        data: { locale, theme },
      });
      await database.task.create({
        data: {
          id: taskId,
          title: "Check the venue layout · راجع توزيع القاعة",
          ownerId,
          creatorId: ownerId,
          requesterId: ownerId,
          dueDate: calendarDateToStorage("2026-10-29"),
          acceptance: "ACCEPTED",
        },
      });
      await signInTaskPersona(context.request, "ali");
      const page = await context.newPage();
      await page.goto(`/tasks/${taskId}`, { waitUntil: "domcontentloaded" });
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        theme.toLowerCase(),
      );

      const more = page.getByRole("button", { name: copy.more, exact: true });
      const menuItem = page.getByRole("menuitem", {
        name: copy.repeat.menu,
        exact: true,
      });
      const dialog = page.getByRole("dialog", {
        name: copy.repeat.title,
        exact: true,
      });
      const interval = dialog.getByRole("spinbutton", {
        name: copy.repeat.interval,
      });
      const sunday = dialog.getByRole("checkbox", { name: day, exact: true });
      const save = dialog.getByRole("button", {
        name: copy.repeat.save,
        exact: true,
      });
      const stop = dialog.getByRole("button", {
        name: copy.repeat.stop,
        exact: true,
      });

      async function openRepeat() {
        await expect(more).toBeEnabled({ timeout: 20_000 });
        const [response] = await Promise.all([
          page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === path &&
              response.request().method() === "GET",
            { timeout: 30_000 },
          ),
          (async () => {
            if (keyboard) {
              await more.press("Enter");
              await expect(menuItem).toBeVisible();
              await menuItem.press("Enter");
            } else {
              await more.tap();
              await menuItem.tap();
            }
            await expect(dialog).toBeVisible();
          })(),
        ]);
        expect(response.status()).toBe(200);
        await expect(interval).toBeEnabled();
      }

      async function submit(button: typeof save) {
        const saved = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === path &&
            response.request().method() === "POST",
        );
        if (keyboard) await button.press("Enter");
        else await button.tap();
        const response = await saved;
        expect(response.status()).toBe(200);
        return taskRecurrenceSchema.parse(await response.json());
      }

      await openRepeat();
      await expect(stop).toHaveCount(0);
      await expect(interval).toHaveValue("1");
      for (const option of await dialog.getByRole("checkbox").all()) {
        if (await option.isChecked()) {
          if (keyboard) await option.press("Space");
          else await option.uncheck();
        }
      }
      if (keyboard) await sunday.press("Space");
      else await sunday.check();
      await expect(sunday).toBeChecked();
      await expect(save).toBeEnabled();
      expect(
        await dialog.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return (
            box.left >= 0 &&
            box.right <= innerWidth &&
            element.scrollWidth <= element.clientWidth + 1
          );
        }),
      ).toBe(true);
      expect((await submit(save)).rule).toEqual({
        weekdays: [0],
        everyNWeeks: 1,
        nextDueDate: "2026-11-01",
      });
      await expect(dialog).toHaveCount(0);
      if (keyboard) await expect(more).toBeFocused();

      await page.reload();
      await openRepeat();
      await expect(sunday).toBeChecked();
      await expect(dialog.locator("time")).toHaveAttribute(
        "datetime",
        "2026-11-01",
      );
      await expect(stop).toBeEnabled();
      await interval.fill("2");
      expect((await submit(save)).rule).toMatchObject({
        weekdays: [0],
        everyNWeeks: 2,
      });
      await expect(dialog).toHaveCount(0);

      await openRepeat();
      await expect(interval).toHaveValue("2");
      expect(await submit(stop)).toEqual({ canManage: true, rule: null });
      await expect(dialog).toHaveCount(0);

      await openRepeat();
      await expect(stop).toHaveCount(0);
      expect((await context.request.get(path)).status()).toBe(200);
    } finally {
      await context.close();
      await database.recurrence.deleteMany({ where: { sourceTaskId: taskId } });
      await database.task.deleteMany({ where: { id: taskId } });
    }
  });
}
