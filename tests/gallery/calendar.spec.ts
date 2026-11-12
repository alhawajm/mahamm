import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };

const messages = { en, ar };
const zone = "Asia/Bahrain";

function dateLabel(locale: "en" | "ar", date: string) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-BH" : "en-GB", {
    calendar: "gregory",
    numberingSystem: "latn",
    timeZone: zone,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${date}T12:00:00.000Z`));
}

for (const locale of ["en", "ar"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${locale} / ${theme}: calendar dates, warnings, keyboard and appearance`, async ({
      page,
      context,
      baseURL,
    }, testInfo) => {
      if (!baseURL) throw new Error("Calendar tests need an explicit origin.");
      const labels = messages[locale].Ui.date;
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: baseURL },
        { name: "MAHAMM_THEME", value: theme, url: baseURL },
      ]);
      await page.goto("/dev/components?allStates=1");
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const section = page.locator("#dates");
      const trigger = section.getByRole("button", {
        name: new RegExp(`^${labels.label} `),
        disabled: false,
      });
      await expect(
        section.getByRole("button", {
          name: new RegExp(`^${labels.label} `),
          disabled: true,
        }),
      ).toBeDisabled();
      await trigger.click();
      const popup = page.getByRole("dialog", {
        name: labels.label,
        exact: true,
      });
      await expect(popup).toBeVisible();
      await page.evaluate(async () => document.fonts.ready);
      await expect(
        popup.getByRole("button", { name: labels.previousMonth }),
      ).toBeVisible();
      await expect(
        popup.getByRole("button", { name: labels.nextMonth }),
      ).toBeVisible();

      const sunday = new Intl.DateTimeFormat(
        locale === "ar" ? "ar-BH" : "en-GB",
        { weekday: "long", timeZone: zone },
      ).format(new Date("2026-10-25T12:00:00.000Z"));
      // DayPicker hides its visual header row from AT; every date button has a full date label.
      await expect(
        popup.locator('thead th[scope="col"]').first(),
      ).toHaveAttribute("aria-label", sunday);
      const dayNumbers = await popup
        .locator("[data-day] button")
        .allTextContents();
      expect(dayNumbers.length).toBeGreaterThanOrEqual(28);
      expect(
        dayNumbers.every((number) => /^(?:[1-9]|[12]\d|3[01])$/.test(number)),
      ).toBe(true);
      for (const day of await popup.locator("[data-day] button").all()) {
        const bounds = await day.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds?.width).toBeGreaterThanOrEqual(44);
        expect(bounds?.height).toBeGreaterThanOrEqual(44);
      }
      const popupBounds = await popup.boundingBox();
      const gridBounds = await popup.getByRole("grid").boundingBox();
      const viewport = page.viewportSize();
      expect(popupBounds).not.toBeNull();
      expect(gridBounds).not.toBeNull();
      if (!popupBounds || !gridBounds || !viewport)
        throw new Error("Missing calendar geometry.");
      expect(popupBounds.x).toBeGreaterThanOrEqual(0);
      expect(popupBounds.x + popupBounds.width).toBeLessThanOrEqual(
        viewport.width,
      );
      expect(popupBounds.y).toBeGreaterThanOrEqual(0);
      expect(popupBounds.y + popupBounds.height).toBeLessThanOrEqual(
        viewport.height,
      );
      expect(gridBounds.x).toBeGreaterThanOrEqual(popupBounds.x);
      expect(gridBounds.x + gridBounds.width).toBeLessThanOrEqual(
        popupBounds.x + popupBounds.width,
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      const accessibility = await new AxeBuilder({ page })
        .include('[role="dialog"]')
        .analyze();
      expect(accessibility.violations).toEqual([]);
      const screenshotDirectory = resolve("design/.local/p0-06-calendar");
      await mkdir(screenshotDirectory, { recursive: true });
      await page.screenshot({
        path: resolve(
          screenshotDirectory,
          `${testInfo.project.name}-${locale}-${theme}.png`,
        ),
        animations: "disabled",
        caret: "hide",
      });

      await popup
        .getByRole("button", { name: labels.tomorrow, exact: true })
        .click();
      await expect(popup).toBeHidden();
      await expect(trigger).toContainText(dateLabel(locale, "2026-10-29"));
      await expect(trigger).toBeFocused();
      await trigger.click();
      await popup
        .getByRole("button", { name: labels.nextWeek, exact: true })
        .click();
      await expect(trigger).toContainText(dateLabel(locale, "2026-11-01"));

      await trigger.click();
      await popup
        .getByRole("button", { name: labels.previousMonth, exact: true })
        .click();
      const holiday = popup.locator('[data-day="2026-10-30"] button');
      await expect(holiday).toBeEnabled();
      await expect(holiday).toHaveAccessibleName(new RegExp(labels.holiday));
      await expect(holiday).toHaveAccessibleName(new RegExp(labels.nonWorking));
      await holiday.click();
      await expect(popup).toBeHidden();
      await expect(trigger).toContainText(dateLabel(locale, "2026-10-30"));
      await expect(trigger).toHaveAccessibleDescription(labels.holiday);
      await expect(trigger.locator("..").getByRole("status")).toHaveText(
        labels.holiday,
      );

      await trigger.click();
      await expect(popup.locator('[data-day="2026-10-30"]')).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(holiday).toBeFocused();
      await page.keyboard.press(locale === "ar" ? "ArrowLeft" : "ArrowRight");
      await expect(
        popup.locator('[data-day="2026-10-31"] button'),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(popup).toBeHidden();
      await expect(trigger).toContainText(dateLabel(locale, "2026-10-31"));
      await expect(trigger).toHaveAccessibleDescription(labels.nonWorking);
      await expect(trigger).toBeFocused();
      await trigger.click();
      await page.keyboard.press("Escape");
      await expect(popup).toBeHidden();
      await expect(trigger).toBeFocused();
      expect(errors).toEqual([]);
    });
  }
}
