import { expect, test } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };

for (const locale of ["en", "ar"]) {
  test(`${locale}: development galleries are absent in production`, async ({
    request,
  }) => {
    for (const route of [
      "/dev/components",
      "/dev/components?allStates=1",
      "/dev/preview",
    ]) {
      const response = await request.get(route, {
        headers: { "Accept-Language": locale },
      });
      expect(response.status()).toBe(404);
      expect(await response.text()).not.toContain("sampleTitle");
    }
  });

  test(`${locale}: production entry exposes no fixture login or protected shell`, async ({
    context,
    page,
    baseURL,
  }) => {
    const messages = locale === "ar" ? ar : en;
    if (!baseURL) throw new Error("An explicit origin is required.");
    await context.addCookies([
      { name: "NEXT_LOCALE", value: locale, url: baseURL },
    ]);
    for (const route of [
      "/",
      "/welcome",
      "/inbox",
      "/team",
      "/projects",
      "/review",
      "/overview",
      "/settings",
      "/stats",
      "/settings/admin",
    ]) {
      await page.goto(route);
      await expect(page).toHaveURL(new URL("/sign-in", baseURL).href);
      await expect(
        page.locator("#test-persona, #test-sign-in, #account-menu-trigger"),
      ).toHaveCount(0);
      await expect(
        page.locator('input[type="password"], input[type="email"]'),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: messages.SignIn.button, exact: true }),
      ).toBeDisabled();
    }
    for (const [error, message] of [
      ["AccessDenied", messages.SignIn.denied],
      ["untrusted-error-detail", messages.SignIn.error],
    ]) {
      await page.goto(`/sign-in?error=${error}`);
      await expect(
        page.getByRole("alert").filter({ hasText: message }),
      ).toBeVisible();
      expect((await page.locator("body").innerText()).includes(error)).toBe(
        false,
      );
    }
    const providers = await context.request.get("/api/auth/providers");
    expect(providers.status()).toBe(200);
    const available: unknown = await providers.json();
    expect(
      available &&
        typeof available === "object" &&
        !("test-persona" in available),
    ).toBe(true);
    const callback = await context.request.post(
      "/api/auth/callback/test-persona",
      {
        form: { persona: "ali" },
        maxRedirects: 0,
      },
    );
    expect(callback.status()).toBeLessThan(500);
    const session = await context.request.get("/api/auth/session");
    const user: unknown = await session.json();
    expect(Boolean(user && typeof user === "object" && "user" in user)).toBe(
      false,
    );
  });
}
