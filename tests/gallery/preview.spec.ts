import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import en from "../../messages/en.json" with { type: "json" };
import ar from "../../messages/ar.json" with { type: "json" };

function toast(page: Page, message: string) {
  return page.locator('li[data-state="open"]').filter({ hasText: message });
}

for (const locale of ["en", "ar"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${locale}/${theme}: focused My Day preview with local capture and tucked-away options`, async ({
      page,
      context,
      baseURL,
    }, testInfo) => {
      if (!baseURL) throw new Error("An explicit base URL is required.");
      const messages = locale === "ar" ? ar : en;
      const t = messages.Ui;
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: baseURL },
        { name: "MAHAMM_THEME", value: theme, url: baseURL },
      ]);
      const writes: string[] = [];
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (request.method() !== "GET" && request.url().includes("/api/"))
          writes.push(request.url());
      });
      await page.goto("/dev/components");
      await expect(page).toHaveURL(new URL("/dev/preview", baseURL).href);
      await expect(
        page.getByRole("heading", { name: t.preview.title, exact: true }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      const brand = page.locator("[data-mahamm-brand]:visible");
      await expect(brand).toHaveCount(1);
      await expect(brand).toHaveAccessibleName(messages.App.brand);
      const primary = page.getByRole("button", {
        name: t.content.emptyAction,
        exact: true,
      });
      const options = page.getByRole("button", {
        name: t.preview.options,
        exact: true,
      });
      const tasks = page.locator("#preview-tasks li[data-preview-task]");
      await expect(primary).toBeVisible();
      await expect(
        page.locator('button[data-variant="primary"]:visible'),
      ).toHaveCount(1);
      await expect(page.getByRole("textbox")).toHaveCount(0);
      await expect(page.getByRole("combobox")).toHaveCount(0);
      await expect(
        page.getByRole("link", { name: t.preview.gallery }),
      ).toHaveCount(0);
      await expect(tasks).toHaveCount(2);
      await expect(tasks.first()).toContainText(t.content.sampleTitle);
      await expect(tasks.nth(1)).toContainText(t.content.secondTitle);
      await page.evaluate(() => document.fonts.ready);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (process.env.UPDATE_UI_SNAPSHOTS === "1") {
        const directory = resolve("design/review/simple-preview");
        await mkdir(directory, { recursive: true });
        await page.screenshot({
          path: resolve(
            directory,
            `my-day-${locale}-${theme}-${testInfo.project.name}.png`,
          ),
          fullPage: true,
          animations: "disabled",
        });
      }
      const firstTask = tasks.first().getByRole("checkbox");
      await firstTask.focus();
      await page.keyboard.press("Space");
      await expect(firstTask).toBeChecked();
      const updated = toast(page, t.preview.updated);
      await expect(updated).toBeVisible();
      await updated.getByRole("button", { name: t.undo, exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(firstTask).not.toBeChecked();
      await expect(updated).toBeHidden();

      await primary.focus();
      await page.keyboard.press("Enter");
      const capture = page.getByRole("dialog", {
        name: t.overlays.captureTitle,
        exact: true,
      });
      const title = capture.locator("#daily-capture");
      await expect(capture).toBeVisible();
      await expect(capture.getByRole("textbox")).toHaveCount(1);
      await expect(capture.getByRole("combobox")).toHaveCount(0);
      await expect(title).toBeFocused();
      await expect(title).toHaveAttribute("dir", "auto");
      await page.keyboard.press("Enter");
      await expect(capture.getByRole("alert")).toHaveText(
        t.preview.titleRequired,
      );
      await expect(title).toHaveAttribute("aria-invalid", "true");
      await expect(title).toBeFocused();
      const capturedTitle =
        locale === "en" ? "Prepare tomorrow’s agenda" : "تجهيز جدول أعمال الغد";
      await title.fill(capturedTitle);
      expect(
        (await new AxeBuilder({ page }).include('[role="dialog"]').analyze())
          .violations,
      ).toEqual([]);
      await page.keyboard.press("Enter");
      await expect(capture).toBeHidden();
      await expect(primary).toBeFocused();
      await expect(tasks).toHaveCount(3);
      await expect(tasks.last()).toContainText(capturedTitle);
      const added = toast(page, t.preview.added);
      await expect(added).toBeVisible();
      await added.getByRole("button", { name: t.undo, exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(tasks).toHaveCount(2);
      await expect(added).toBeHidden();

      await primary.focus();
      await page.keyboard.press("Enter");
      await expect(title).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(capture).toBeHidden();
      await expect(primary).toBeFocused();

      await page.keyboard.press("Enter");
      await expect(title).toBeFocused();
      await title.fill(capturedTitle);
      await page.keyboard.press("Enter");
      await expect(tasks).toHaveCount(3);
      await page.reload();
      await expect(tasks).toHaveCount(2);
      await expect(page.getByText(capturedTitle, { exact: true })).toHaveCount(
        0,
      );

      await options.focus();
      await page.keyboard.press("Enter");
      const settings = page.getByRole("dialog", {
        name: t.preview.options,
        exact: true,
      });
      await expect(settings).toBeVisible();
      expect(
        (await new AxeBuilder({ page }).include('[role="dialog"]').analyze())
          .violations,
      ).toEqual([]);
      const opposite = locale === "en" ? "ar" : "en";
      await settings
        .getByRole("combobox", { name: t.language, exact: true })
        .selectOption(opposite);
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        opposite === "ar" ? "rtl" : "ltr",
      );
      const changed = (opposite === "ar" ? ar : en).Ui;
      const oppositeTheme = theme === "light" ? "DARK" : "LIGHT";
      await page
        .getByRole("combobox", { name: changed.appearance, exact: true })
        .selectOption(oppositeTheme);
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        oppositeTheme.toLowerCase(),
      );
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(
        page.getByRole("button", {
          name: changed.preview.options,
          exact: true,
        }),
      ).toBeFocused();
      await expect(page.getByRole("combobox")).toHaveCount(0);
      expect(
        (await context.cookies()).find(
          (cookie) => cookie.name === "NEXT_LOCALE",
        )?.value,
      ).toBe(locale);
      expect(
        (await context.cookies()).find(
          (cookie) => cookie.name === "MAHAMM_THEME",
        )?.value,
      ).toBe(theme);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(tasks).toHaveCount(2);
      expect(writes).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}
