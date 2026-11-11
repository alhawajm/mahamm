import { expect, test } from "@playwright/test";

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: production CSP allows trusted scripts and blocks untrusted inline code`, async ({
    page,
    context,
    baseURL,
  }) => {
    if (!baseURL) throw new Error("An explicit browser origin is required.");
    await context.addCookies([
      { name: "NEXT_LOCALE", value: locale, url: baseURL },
    ]);
    await page.addInitScript(() => {
      let blocked = 0;
      Object.defineProperty(window, "__mahammBlockedInlineScripts", {
        get: () => blocked,
      });
      document.addEventListener("securitypolicyviolation", (event) => {
        if (
          event.disposition === "enforce" &&
          event.blockedURI === "inline" &&
          ["script-src", "script-src-elem"].includes(event.effectiveDirective)
        )
          blocked++;
      });
    });
    let injectedDocuments = 0;
    await page.route(
      (url) =>
        url.origin === new URL(baseURL).origin && url.pathname === "/sign-in",
      async (route) => {
        if (
          !route.request().isNavigationRequest() ||
          route.request().resourceType() !== "document"
        )
          return route.continue();
        const actual = await route.fetch();
        const body = await actual.text();
        if (!body.includes("</head>"))
          throw new Error("The document has no parser insertion point.");
        injectedDocuments++;
        // Preserve the real enforcing response policy and all trusted script nonces.
        // Parser insertion avoids Playwright's privileged evaluation execution context.
        await route.fulfill({
          response: actual,
          body: body.replace(
            "</head>",
            '<script id="csp-untrusted-parser-probe">window.__mahammUntrustedScriptExecuted = true;</script></head>',
          ),
        });
      },
    );
    const response = await page.goto("/sign-in");
    if (!response) throw new Error("Sign-in returned no document response.");
    expect(injectedDocuments).toBe(1);
    const headers = response.headers();
    const policy = headers["content-security-policy"];
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("font-src 'self'");
    const scriptPolicy = policy
      .split(";")
      .find((directive) => directive.trim().startsWith("script-src"));
    expect(scriptPolicy).toContain("'strict-dynamic'");
    expect(scriptPolicy).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["x-frame-options"]).toBe("DENY");
    // Loopback production checks stay HTTP; HSTS is asserted on HTTPS proxy requests in units.
    expect(headers["strict-transport-security"]).toBeUndefined();
    const nonce = await page
      .locator("#theme-bootstrap")
      .evaluate((element) => (element as HTMLScriptElement).nonce);
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{32}$/);
    expect(scriptPolicy).toContain(`'nonce-${nonce}'`);
    const scriptNonces = await page.locator("script").evaluateAll((scripts) =>
      scripts
        .filter((script) => script instanceof HTMLScriptElement)
        .filter((script) => script.id !== "csp-untrusted-parser-probe")
        .filter(
          (script) =>
            !script.type || ["text/javascript", "module"].includes(script.type),
        )
        .map((script) => script.nonce),
    );
    expect(scriptNonces.length).toBeGreaterThan(1);
    expect(scriptNonces.every((value) => value === nonce)).toBe(true);
    expect(
      await page.evaluate(
        () => Reflect.get(window, "__mahammUntrustedScriptExecuted") === true,
      ),
    ).toBe(false);
    await expect
      .poll(() =>
        page.evaluate(() =>
          Reflect.get(window, "__mahammBlockedInlineScripts"),
        ),
      )
      .toBeGreaterThan(0);
    // A real language change proves hydration still works under the enforcing CSP.
    await page
      .locator("#preference-language")
      .selectOption(locale === "en" ? "ar" : "en");
    await expect(page.locator("html")).toHaveAttribute(
      "lang",
      locale === "en" ? "ar" : "en",
    );
    await expect(page.locator("#preference-language")).toBeEnabled();
    await page.reload();
    expect(injectedDocuments).toBe(2);
    const nextNonce = await page
      .locator("#theme-bootstrap")
      .evaluate((element) => (element as HTMLScriptElement).nonce);
    expect(nextNonce).not.toBe(nonce);
  });
}
