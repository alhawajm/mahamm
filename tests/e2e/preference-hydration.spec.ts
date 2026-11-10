import { expect, test } from "@playwright/test";

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: preference controls wait for hydration before accepting input`, async ({
    page,
    context,
    baseURL,
  }) => {
    if (!baseURL) throw new Error("An explicit origin is required.");
    await context.addCookies([
      { name: "NEXT_LOCALE", value: locale, url: baseURL },
    ]);
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/_next\/static\/.*\.js(?:\?|$)/, async (route) => {
      await ready;
      await route.continue();
    });
    try {
      await page.goto("/", { waitUntil: "commit" });
      const language = page.locator("#preference-language");
      const appearance = page.locator("#preference-theme");
      await expect(language).toBeVisible();
      await expect(language).toBeDisabled();
      await expect(appearance).toBeDisabled();
      release();
      await expect(language).toBeEnabled();
      await expect(appearance).toBeEnabled();
      const target = locale === "en" ? "ar" : "en";
      await language.focus();
      await language.selectOption(target);
      await expect(page.locator("html")).toHaveAttribute("lang", target);
      await expect(language).toBeFocused();
    } finally {
      release();
    }
  });
}
