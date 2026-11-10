import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import en from "../../messages/en.json" with { type: "json" };
import ar from "../../messages/ar.json" with { type: "json" };

for (const locale of ["en", "ar"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${locale}/${theme}: My Day composition and temporary choices`, async ({
      page,
      context,
      baseURL,
    }, testInfo) => {
      if (!baseURL) throw new Error("An explicit base URL is required.");
      const t = (locale === "ar" ? ar : en).Ui;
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
      await page.goto("/dev/preview");
      await expect(
        page.getByRole("heading", { name: t.preview.title, exact: true }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.evaluate(() => document.fonts.ready);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (process.env.UPDATE_UI_SNAPSHOTS === "1") {
        const directory = resolve("design/review/p0-06");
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
      const primary = page.getByRole("button", {
        name: t.content.emptyAction,
        exact: true,
      });
      await primary.focus();
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("dialog", { name: t.overlays.captureTitle }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(primary).toBeFocused();
      const opposite = locale === "en" ? "ar" : "en";
      await page
        .getByRole("combobox", { name: t.language, exact: true })
        .selectOption(opposite);
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        opposite === "ar" ? "rtl" : "ltr",
      );
      expect(
        (await context.cookies()).find(
          (cookie) => cookie.name === "NEXT_LOCALE",
        )?.value,
      ).toBe(locale);
      expect(writes).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
}
