import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import { failureSummaryNotificationKeyPrefix } from "../../src/lib/notifications";
import {
  browserTaskDatabase,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P2-01 failure summary");
const adminId = SEED_IDS.users.mohamed;
const previousDay = "2026-10-27";
const createdAt = new Date(SEED_REFERENCE_ISO);
const profileFields = { locale: true, theme: true, updatedAt: true } as const;

test.beforeAll(async () => {
  await seedDatabase(database);
});
test.afterAll(async () => {
  await database.$disconnect();
});

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: admin failure summaries remain readable and keyboard-operable across appearance and viewport`, async ({
    page,
  }) => {
    const copy = locale === "ar" ? ar : en;
    const original = await database.user.findUniqueOrThrow({
      where: { id: adminId },
      select: profileFields,
    });
    const notice = await database.notification.create({
      data: {
        id: `failure-summary-e2e-${randomUUID()}`,
        type: "JOB_FAILURE_SUMMARY",
        userId: adminId,
        dedupeKey: `${failureSummaryNotificationKeyPrefix}${adminId}:${previousDay}`,
        data: { date: previousDay, failedRuns: 3, affectedJobs: 2 },
        createdAt,
      },
      select: { id: true },
    });
    try {
      await page.setExtraHTTPHeaders({
        "x-mahamm-test-now": SEED_REFERENCE_ISO,
      });
      await signInTaskPersona(page.request, "mohamed");
      for (const theme of ["LIGHT", "DARK"] as const) {
        for (const width of [375, 1440]) {
          await database.user.update({
            where: { id: adminId },
            data: { locale, theme },
          });
          await database.notification.update({
            where: { id: notice.id },
            data: { readAt: null },
          });
          await page.setViewportSize({
            width,
            height: width === 375 ? 844 : 1000,
          });
          const unread = page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname ===
                "/api/notifications/unread" && response.ok(),
          );
          await page.goto("/", { waitUntil: "domcontentloaded" });
          await unread;
          await expect(page.locator("html")).toHaveAttribute("lang", locale);
          await expect(page.locator("html")).toHaveAttribute(
            "dir",
            locale === "ar" ? "rtl" : "ltr",
          );
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            theme.toLowerCase(),
          );
          await page.locator("[data-notifications-trigger]").click();
          const dialog = page.getByRole("dialog", {
            name: copy.Notifications.title,
            exact: true,
          });
          const link = dialog.locator(`#notification-${notice.id}`);
          await expect(link).toBeVisible();
          const date = await page.evaluate(
            ({ locale, value }) =>
              new Intl.DateTimeFormat(locale, {
                dateStyle: "medium",
                timeZone: "UTC",
                numberingSystem: "latn",
              }).format(new Date(`${value}T00:00:00.000Z`)),
            { locale, value: previousDay },
          );
          const sentence = copy.Notifications.jobFailureSummary
            .replace("{date}", date)
            .replace("{runs}", "3")
            .replace("{jobs}", "2");
          await expect(link.locator("p")).toHaveText(sentence);
          await expect(link).toHaveAttribute("href", "/settings/admin");
          const bounds = await link.boundingBox();
          expect(bounds).not.toBeNull();
          expect(bounds!.height).toBeGreaterThanOrEqual(44);
          await expect
            .poll(async () => {
              const current = await link.boundingBox();
              return (
                current !== null &&
                current.x >= 0 &&
                current.x + current.width <= width
              );
            })
            .toBe(true);
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
          ).toBe(true);
          expect(
            (
              await new AxeBuilder({ page })
                .include('[role="dialog"]')
                .analyze()
            ).violations,
          ).toEqual([]);
          await link.focus();
          await expect(link).toBeFocused();
          await page.keyboard.press("Enter");
          await expect(page).toHaveURL(/\/settings\/admin$/u);
          await expect
            .poll(
              async () =>
                (
                  await database.notification.findUniqueOrThrow({
                    where: { id: notice.id },
                  })
                ).readAt !== null,
            )
            .toBe(true);
        }
      }
    } finally {
      await database.notification.deleteMany({
        where: { id: notice.id, userId: adminId },
      });
      await database.user.update({ where: { id: adminId }, data: original });
    }
  });
}
