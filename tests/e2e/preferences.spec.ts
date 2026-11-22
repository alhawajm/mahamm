import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };

type Locale = "en" | "ar";
type Theme = "SYSTEM" | "LIGHT" | "DARK";

const labels = {
  en: { language: "Language", appearance: "Appearance" },
  ar: { language: "اللغة", appearance: "المظهر" },
} as const;

const backgrounds = {
  light: "rgb(246, 245, 248)",
  dark: "rgb(15, 15, 15)",
} as const;

function requireOrigin(baseURL: string | undefined): string {
  if (!baseURL) throw new Error("Browser tests require an explicit base URL.");
  return new URL(baseURL).origin;
}

async function expectPreferences(
  page: Page,
  locale: Locale,
  theme: Theme,
  effective: "light" | "dark",
) {
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(page.locator("html")).toHaveAttribute(
    "dir",
    locale === "ar" ? "rtl" : "ltr",
  );
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme-preference",
    theme,
  );
  await expect(page.locator("html")).toHaveAttribute("data-theme", effective);
  await expect(
    page.getByRole("combobox", { name: labels[locale].language, exact: true }),
  ).toHaveValue(locale);
  await expect(page.locator("#preference-theme")).toHaveCount(0);
  await expect(page.locator("html")).toHaveCSS(
    "background-color",
    backgrounds[effective],
  );
}

for (const locale of ["en", "ar"] as const) {
  for (const theme of ["SYSTEM", "LIGHT", "DARK"] as const) {
    test(`${locale} / ${theme}: public language persists with device appearance and remains accessible`, async ({
      baseURL,
      context,
      page,
    }) => {
      const origin = requireOrigin(baseURL);
      const system = theme === "DARK" ? "light" : "dark";
      await page.emulateMedia({ colorScheme: system });
      await context.addCookies([
        { name: "NEXT_LOCALE", value: locale, url: origin },
        { name: "MAHAMM_THEME", value: theme.toLowerCase(), url: origin },
      ]);
      const errors: string[] = [];
      let preferenceRequests = 0;
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (new URL(request.url()).pathname === "/api/me/preferences") {
          preferenceRequests++;
        }
      });
      await page.goto("/sign-in");
      const language = page.locator("#preference-language");
      await language.selectOption(locale === "ar" ? "en" : "ar");
      await language.selectOption(locale);
      const effective = theme === "SYSTEM" ? system : theme.toLowerCase();
      if (effective !== "light" && effective !== "dark") {
        throw new Error("Unexpected effective theme in browser fixture.");
      }
      await expectPreferences(page, locale, theme, effective);
      await expect
        .poll(async () => {
          const cookies = await context.cookies(origin);
          return cookies.find((cookie) => cookie.name === "NEXT_LOCALE")?.value;
        })
        .toBe(locale);
      expect(
        (await context.cookies(origin)).find(
          (cookie) => cookie.name === "MAHAMM_THEME",
        )?.value,
      ).toBe(theme.toLowerCase());
      await page.reload();
      await expectPreferences(page, locale, theme, effective);
      expect(preferenceRequests).toBe(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(errors).toEqual([]);
      for (const id of ["preference-language"]) {
        const target = await page.locator(`#${id}`).boundingBox();
        expect(target).not.toBeNull();
        expect(target?.width).toBeGreaterThanOrEqual(44);
        expect(target?.height).toBeGreaterThanOrEqual(44);
      }
      const accessibility = await new AxeBuilder({ page }).analyze();
      expect(accessibility.violations).toEqual([]);
    });
  }
}

test("public language works by keyboard without losing focus", async ({
  baseURL,
  context,
  page,
}) => {
  await page.goto("/sign-in");
  const language = page.locator("#preference-language");
  await expect(language).toBeEnabled();
  await language.focus();
  await expect(language).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(language).toBeEnabled();
  await expect(language).toBeFocused();
  await expect(language).toHaveAccessibleName(labels.ar.language);
  expect(
    await language.evaluate((element) => {
      const style = getComputedStyle(element);
      return (
        element.matches(":focus-visible") &&
        (style.outlineStyle !== "none" || style.boxShadow !== "none")
      );
    }),
  ).toBe(true);
  const cookies = await context.cookies(requireOrigin(baseURL));
  expect(cookies.find((cookie) => cookie.name === "NEXT_LOCALE")?.value).toBe(
    "ar",
  );
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(language).toBeEnabled();
  await language.focus();
  await expect(language).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(language).toBeEnabled();
  await expect(language).toBeFocused();

  await expect(page.locator("#preference-theme")).toHaveCount(0);
});

test("System follows live OS changes while explicit appearance remains fixed", async ({
  baseURL,
  context,
  page,
}) => {
  const origin = requireOrigin(baseURL);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/sign-in");
  await expectPreferences(page, "en", "SYSTEM", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expectPreferences(page, "en", "SYSTEM", "dark");
  await context.addCookies([
    { name: "MAHAMM_THEME", value: "light", url: origin },
  ]);
  await page.reload();
  await expectPreferences(page, "en", "LIGHT", "light");
  await page.emulateMedia({ colorScheme: "light" });
  await page.emulateMedia({ colorScheme: "dark" });
  await expectPreferences(page, "en", "LIGHT", "light");
  await context.addCookies([
    { name: "MAHAMM_THEME", value: "dark", url: origin },
  ]);
  await page.reload();
  await page.emulateMedia({ colorScheme: "light" });
  await expectPreferences(page, "en", "DARK", "dark");
});

for (const preference of ["SYSTEM", "LIGHT", "DARK"] as const) {
  test(`${preference}: correct appearance is painted before hydration`, async ({
    baseURL,
    context,
    page,
  }) => {
    const origin = requireOrigin(baseURL);
    const system = preference === "DARK" ? "light" : "dark";
    const expected = preference === "LIGHT" ? "light" : "dark";
    await page.emulateMedia({ colorScheme: system });
    await context.addCookies([
      {
        name: "MAHAMM_THEME",
        value: preference.toLowerCase(),
        url: origin,
      },
    ]);
    await page.addInitScript(() => {
      const samples: string[] = [];
      Object.defineProperty(window, "__mahammPaintBackgrounds", {
        value: samples,
      });
      const sample = () => {
        if (document.documentElement && document.body) {
          const background = getComputedStyle(
            document.documentElement,
          ).backgroundColor;
          if (background !== "rgba(0, 0, 0, 0)") samples.push(background);
        }
      };
      // Attribute changes are sampled at a paint boundary, not during parsing.
      new MutationObserver(() => requestAnimationFrame(sample)).observe(
        document,
        {
          attributes: true,
          attributeFilter: ["data-theme"],
          childList: true,
          subtree: true,
        },
      );
      const frame = () => {
        sample();
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    // The inline bootstrap must work even when React cannot hydrate yet.
    await page.route(/\/_next\/static\/.*\.js(?:\?|$)/, (route) =>
      route.abort(),
    );
    await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", expected);
    await expect(page.locator("html")).toHaveCSS(
      "background-color",
      backgrounds[expected],
    );
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
    );
    const samples = await page.evaluate(() => {
      const value: unknown = Reflect.get(window, "__mahammPaintBackgrounds");
      if (!Array.isArray(value)) return [];
      return value.filter(
        (entry): entry is string => typeof entry === "string",
      );
    });
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.every((sample) => sample === backgrounds[expected])).toBe(
      true,
    );
  });
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: mixed Arabic, Latin and Western digits use the actual brand fonts`, async ({
    baseURL,
    context,
    page,
  }) => {
    await context.addCookies([
      { name: "NEXT_LOCALE", value: locale, url: requireOrigin(baseURL) },
    ]);
    const externalFonts: string[] = [];
    page.on("request", (request) => {
      if (
        request.resourceType() === "font" &&
        new URL(request.url()).origin !== requireOrigin(baseURL)
      ) {
        externalFonts.push(new URL(request.url()).origin);
      }
    });
    await page.goto("/sign-in");
    // Finish a real client interaction/refresh before inserting DOM-only probes.
    const language = page.locator("#preference-language");
    await language.selectOption(locale === "en" ? "ar" : "en");
    await expect(language).toBeEnabled();
    await language.selectOption(locale);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.getByRole("status")).toHaveText(
      locale === "ar" ? "تم الحفظ" : "Saved",
    );
    await expect(language).toBeEnabled();
    await page.evaluate(async () => {
      const sentence = document.createElement("p");
      sentence.id = "font-acceptance-sentence";
      sentence.dir = "auto";
      for (const [id, text] of [
        ["arabic", "مرحبا"],
        ["latin", "Mahamm"],
        ["digits", "2026"],
      ]) {
        const run = document.createElement("span");
        run.id = `font-acceptance-${id}`;
        run.textContent = text;
        sentence.append(run, " ");
      }
      document.querySelector("main")?.append(sentence);
      sentence.getBoundingClientRect();
      await document.fonts.ready;
    });
    const cdp = await context.newCDPSession(page);
    try {
      await cdp.send("DOM.enable");
      await cdp.send("CSS.enable");
      const { root } = await cdp.send("DOM.getDocument");
      for (const [run, expectedFamily] of [
        ["arabic", "Tajawal"],
        ["latin", "Montserrat"],
        ["digits", "Montserrat"],
      ]) {
        const { nodeId } = await cdp.send("DOM.querySelector", {
          nodeId: root.nodeId,
          selector: `#font-acceptance-${run}`,
        });
        expect(nodeId).toBeGreaterThan(0);
        const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", {
          nodeId,
        });
        const used = fonts.filter((font) => font.glyphCount > 0);
        expect(used.length).toBeGreaterThan(0);
        expect(
          used.every(
            (font) =>
              font.isCustomFont && font.familyName.includes(expectedFamily),
          ),
        ).toBe(true);
      }
    } finally {
      await cdp.detach();
    }
    await expect(page.locator("#font-acceptance-digits")).toHaveText("2026");
    expect(externalFonts).toEqual([]);
  });
}

test("Mahamm branding follows appearance and language without mirroring the artwork", async ({
  baseURL,
  context,
  page,
}) => {
  await context.addCookies([
    { name: "MAHAMM_THEME", value: "system", url: requireOrigin(baseURL) },
  ]);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/sign-in");
  const brand = page.locator("[data-mahamm-brand]:visible");
  async function layers() {
    await expect(brand).toHaveCount(1);
    return brand.evaluate((element) =>
      [...element.children].map((layer) => {
        const css = getComputedStyle(layer);
        const rect = layer.getBoundingClientRect();
        return {
          mask: css.maskImage,
          ink: css.backgroundColor,
          orientation:
            css.transform === "none"
              ? 1
              : new DOMMatrixReadOnly(css.transform).a,
          scale: css.scale === "none" ? 1 : Number.parseFloat(css.scale),
          x: rect.x,
          width: rect.width,
        };
      }),
    );
  }
  await expect(brand).toHaveAccessibleName(en.App.brand);
  const light = await layers();
  expect(light).toHaveLength(2);
  expect(light[0].mask).toContain("/brand/mahamm-mark.png");
  expect(light[1].mask).toContain("/brand/mahamm-wordmark-en.png");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const dark = await layers();
  expect(dark.map(({ mask }) => mask)).toEqual(light.map(({ mask }) => mask));
  expect(dark.map(({ ink }) => ink)).not.toEqual(light.map(({ ink }) => ink));

  await page.locator("#preference-language").selectOption("ar");
  await expect(brand).toHaveAccessibleName(ar.App.brand);
  await expect(brand).toHaveAttribute("dir", "rtl");
  const rtl = await layers();
  expect(rtl[0].mask).toBe(dark[0].mask);
  expect(rtl[1].mask).toContain("/brand/mahamm-wordmark-ar.png");
  expect(rtl[0].x).toBeGreaterThanOrEqual(rtl[1].x + rtl[1].width);
  for (const layer of rtl) {
    expect(layer.orientation).toBeGreaterThan(0);
    expect(layer.scale).toBeGreaterThan(0);
  }
});
