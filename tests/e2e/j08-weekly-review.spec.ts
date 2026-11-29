import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { User } from "../../src/generated/prisma/client";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  browserTaskDatabase,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("J8 weekly review");
const { mohamed } = SEED_IDS.users;
const visit = { locale: true, theme: true } as const;
const eventId = `j08-event-${randomUUID()}`;
const taskId = `j08-task-${randomUUID()}`;
const eventName = "Community workshops · ورش المجتمع";
const taskTitle = "Confirm the venue · تأكيد مكان الفعالية";
let preferences: Pick<User, keyof typeof visit> | undefined;

test.beforeAll(async () => {
  await seedDatabase(database);
  preferences = await database.user.findUniqueOrThrow({
    where: { id: mohamed },
    select: visit,
  });
  await database.project.create({
    data: {
      id: eventId,
      name: eventName,
      ownerId: mohamed,
      type: "EVENT",
      eventDate: calendarDateToStorage("2026-11-12"),
    },
  });
  await database.task.create({
    data: {
      id: taskId,
      title: taskTitle,
      projectId: eventId,
      ownerId: mohamed,
      creatorId: mohamed,
      requesterId: mohamed,
      dueDate: calendarDateToStorage("2026-10-22"),
      status: "DONE",
      completedAt: new Date("2026-10-22T09:00:00Z"),
    },
  });
});

test.afterAll(async () => {
  try {
    if (preferences)
      await database.user.update({ where: { id: mohamed }, data: preferences });
    await database.task.deleteMany({ where: { id: taskId } });
    await database.project.deleteMany({ where: { id: eventId } });
  } finally {
    await database.$disconnect();
  }
});

for (const { locale, theme, display } of [
  { locale: "en", theme: "LIGHT", display: "tv" },
  { locale: "ar", theme: "DARK", display: "tv" },
  { locale: "en", theme: "DARK", display: "phone" },
  { locale: "ar", theme: "LIGHT", display: "phone" },
] as const) {
  test(`${locale}: presentation navigation in ${theme.toLowerCase()} on ${display}`, async ({
    browser,
    baseURL,
  }, testInfo) => {
    const messages = locale === "ar" ? ar : en;
    const copy = messages.WeeklyReview;
    await database.user.update({
      where: { id: mohamed },
      data: { locale, theme },
    });
    const tv = display === "tv";
    const viewport = tv
      ? { width: 1536, height: 864 }
      : { width: 375, height: 844 };
    const context = await browser.newContext({
      baseURL,
      viewport,
      deviceScaleFactor: tv ? 1.25 : 1,
      hasTouch: !tv,
      extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
    });
    try {
      await signInTaskPersona(context.request, "mohamed");
      const page = await context.newPage();
      await page.goto("/review");
      const region = page.getByRole("region", {
        name: copy.title,
        exact: true,
      });
      if (tv) {
        await region.getByRole("link", { name: copy.present }).press("Enter");
        await expect(page).toHaveURL(/\/review\/present$/u);
        await expect(page.getByRole("main")).toHaveAttribute(
          "data-presentation",
          "true",
        );
        await expect(page.getByRole("banner")).toHaveCount(0);
      }
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        theme.toLowerCase(),
      );
      await expect(
        region.getByRole("heading", { name: copy.sections.done, exact: true }),
      ).toBeVisible();
      await expect(region.getByRole("link", { name: taskTitle })).toBeVisible();
      expect(
        await page.evaluate(() => ({
          width: window.innerWidth,
          ratio: window.devicePixelRatio,
          fits: document.documentElement.scrollWidth <= window.innerWidth,
        })),
      ).toEqual({ width: viewport.width, ratio: tv ? 1.25 : 1, fits: true });

      const next = region.getByRole("button", { name: copy.next, exact: true });
      await next.focus();
      await next.press("Enter");
      await expect(next).toBeFocused();
      await expect(
        region.getByRole("heading", {
          name: copy.sections.decisions,
          exact: true,
        }),
      ).toBeVisible();

      const advance = locale === "ar" ? "ArrowLeft" : "ArrowRight";
      const retreat = locale === "ar" ? "ArrowRight" : "ArrowLeft";
      if (tv) {
        await next.press(advance);
      } else {
        const panel = region.getByRole("region", {
          name: copy.sections.decisions,
        });
        const bounds = await panel.boundingBox();
        if (!bounds) throw new Error("The decisions section must be visible.");
        const cdp = await context.newCDPSession(page);
        try {
          const start = {
            x: bounds.x + bounds.width * 0.5,
            y: bounds.y + bounds.height - 12,
          };
          const distance = locale === "ar" ? 98 : -98;
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [start],
          });
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [{ x: start.x + distance, y: start.y }],
          });
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchEnd",
            touchPoints: [],
          });
        } finally {
          await cdp.detach();
        }
      }
      await expect(
        region.getByRole("heading", {
          name: copy.sections.blocked,
          exact: true,
        }),
      ).toBeVisible();
      await next.press(advance);
      await expect(region.getByRole("link", { name: eventName })).toBeVisible();
      await expect(region.getByRole("progressbar")).toHaveAttribute(
        "aria-valuenow",
        "100",
      );
      await page.screenshot({
        path: testInfo.outputPath("coming-up.png"),
        scale: "device",
      });
      await next.press(advance);
      await expect(
        region.getByRole("heading", {
          name: copy.sections.loadCheck,
          exact: true,
        }),
      ).toBeVisible();
      await expect(next).toHaveAttribute("aria-disabled", "true");
      await next.press(retreat);
      await expect(
        region.getByRole("heading", {
          name: copy.sections.comingUp,
          exact: true,
        }),
      ).toBeVisible();

      const accessibility = await new AxeBuilder({ page }).analyze();
      expect(
        accessibility.violations.filter(
          ({ impact }) => impact === "serious" || impact === "critical",
        ),
      ).toEqual([]);
      if (tv) {
        await region
          .getByRole("link", { name: copy.exitPresentation })
          .press("Enter");
        await expect(page).toHaveURL(/\/review$/u);
        await expect(page.getByRole("banner")).toBeVisible();
        await expect(
          page.getByRole("link", { name: messages.Shell.review, exact: true }),
        ).toBeVisible();
        await context.setExtraHTTPHeaders({
          "x-mahamm-test-now": "2026-10-31T21:00:00Z",
        });
        await page.goto("/review");
        await expect(
          page.getByRole("link", {
            name: messages.Shell.reviewToday,
            exact: true,
          }),
        ).toBeVisible();
      }
    } finally {
      await context.close();
    }
  });
}
