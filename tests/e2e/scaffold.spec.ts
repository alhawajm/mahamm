import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };

for (const locale of ["en", "ar"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`${locale} / ${theme}: branded, accessible public sign-in`, async ({
      context,
      page,
    }) => {
      const messages = locale === "ar" ? ar : en;
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: "http://127.0.0.1:3000" },
        { name: "MAHAMM_THEME", value: theme, url: "http://127.0.0.1:3000" },
      ]);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const response = await page.goto("/sign-in");

      expect(response?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        locale === "ar" ? "rtl" : "ltr",
      );
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(
        page.getByRole("heading", {
          name: messages.App.name,
          level: 1,
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByText(messages.App.description)).toBeVisible();
      const mark = page.locator("[data-mahamm-brand]:visible");
      await expect(mark).toHaveCount(1);
      await expect(mark).toHaveRole("img");
      await expect(mark).toHaveAccessibleName(messages.App.brand);
      await expect(mark).not.toHaveAttribute("data-compact", "true");
      for (const path of [
        "/brand/mahamm-mark.png",
        `/brand/mahamm-wordmark-${locale}.png`,
        "/icons/icon-192.png",
      ]) {
        const asset = await page.request.get(path);
        expect(asset.status()).toBe(200);
        expect(asset.headers()["content-type"]).toContain("image/png");
      }
      await expect(page.locator("#preference-language")).toHaveValue(locale);
      await expect(page.locator("#preference-theme")).toHaveCount(0);
      await expect(
        page.locator('input[type="email"], input[type="password"]'),
      ).toHaveCount(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(errors).toEqual([]);

      const accessibility = await new AxeBuilder({ page }).analyze();
      expect(accessibility.violations).toEqual([]);
    });
  }
}
