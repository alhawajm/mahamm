import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIResponse } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P1-11 admin email");
const route = "/settings/admin/system";
const endpoint = "/api/admin/test-email";
const adminId = SEED_IDS.users.mohamed;
const origin = { Origin: fixtureOrigin };
const messageKeys = {
  UNAUTHENTICATED: "TaskErrors.unauthenticated",
  FORBIDDEN: "TaskErrors.forbidden",
  INVALID_INPUT: "TaskErrors.invalidInput",
  UNAVAILABLE: "TaskErrors.unavailable",
} as const;

async function expectSafeError(
  response: APIResponse,
  status: number,
  code: keyof typeof messageKeys,
) {
  expect(response.status()).toBe(status);
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.json()).toEqual({
    error: { code, messageKey: messageKeys[code] },
  });
}

test.beforeAll(async () => {
  await seedDatabase(database);
});

test.afterAll(async () => {
  await database.$disconnect();
});

test("the test-mail endpoint validates the session, role, destination and origin", async ({
  request,
}) => {
  const adminPayload = { actorId: adminId };
  await expectSafeError(
    await request.post(endpoint, { headers: origin, data: adminPayload }),
    401,
    "UNAUTHENTICATED",
  );

  for (const persona of ["ali", "yousif"] as const) {
    await signInTaskPersona(request, persona);
    expect((await request.get(route, { maxRedirects: 0 })).status()).toBe(403);
    await expectSafeError(
      await request.post(endpoint, {
        headers: origin,
        data: { actorId: SEED_IDS.users[persona] },
      }),
      403,
      "FORBIDDEN",
    );
  }

  await signInTaskPersona(request, "mohamed");
  await expectSafeError(
    await request.post(endpoint, {
      headers: origin,
      data: { actorId: SEED_IDS.users.ali },
    }),
    403,
    "FORBIDDEN",
  );
  await expectSafeError(
    await request.post(endpoint, {
      headers: origin,
      data: { ...adminPayload, to: "peer@seed.mahamm.invalid" },
    }),
    400,
    "INVALID_INPUT",
  );
  await expectSafeError(
    await request.post(endpoint, {
      headers: { Origin: "https://outside.example.invalid" },
      data: adminPayload,
    }),
    403,
    "FORBIDDEN",
  );
  await expectSafeError(
    await request.post(endpoint, {
      headers: { ...origin, "Content-Type": "text/plain" },
      data: JSON.stringify(adminPayload),
    }),
    415,
    "INVALID_INPUT",
  );
  await expectSafeError(
    await request.post(endpoint, { headers: origin, data: adminPayload }),
    503,
    "UNAVAILABLE",
  );
});

for (const [locale, theme, direction, viewport, copy] of [
  ["en", "LIGHT", "ltr", { width: 1440, height: 1000 }, en],
  ["ar", "DARK", "rtl", { width: 375, height: 844 }, ar],
] as const) {
  test(`${locale}: the admin email control is clear and keyboard accessible without Outlook configured`, async ({
    page,
  }) => {
    const where = { id: adminId };
    const original = await database.user.findUniqueOrThrow({
      where,
      select: { locale: true, theme: true, updatedAt: true },
    });
    try {
      await database.user.update({ where, data: { locale, theme } });
      await signInTaskPersona(page.request, "mohamed");
      await page.setViewportSize(viewport);
      expect(
        (await page.goto(route, { waitUntil: "domcontentloaded" }))?.status(),
      ).toBe(200);

      const html = page.locator("html");
      await expect(html).toHaveAttribute("lang", locale);
      await expect(html).toHaveAttribute("dir", direction);
      await expect(html).toHaveAttribute("data-theme", theme.toLowerCase());
      const main = page.getByRole("main");
      await expect(main.getByRole("heading", { level: 1 })).toHaveText(
        copy.AdminSystem.title,
      );
      const system = main.getByRole("region", {
        name: copy.AdminSystem.email,
        exact: true,
      });
      const send = system.getByRole("button", {
        name: copy.AdminMail.send,
        exact: true,
      });
      const back = main.getByRole("link", {
        name: copy.AdminSettings.back,
        exact: true,
      });

      await expect(system.getByRole("button")).toHaveCount(1);
      await expect(system.getByText(copy.AdminMail.description)).toBeVisible();
      await expect(system.getByRole("status")).toHaveText(
        copy.AdminMail.unavailable,
      );
      await expect(send).toBeDisabled();
      await expect(back).toHaveAttribute("href", "/settings/admin");
      const target = await send.boundingBox();
      expect(target?.width).toBeGreaterThanOrEqual(44);
      expect(target?.height).toBeGreaterThanOrEqual(44);
      expect(
        await html.evaluate((element) => element.scrollWidth),
      ).toBeLessThanOrEqual(viewport.width);

      let attempts = 0;
      page.on("request", (request) => {
        if (
          request.method() === "POST" &&
          new URL(request.url()).pathname === endpoint
        ) {
          attempts += 1;
        }
      });
      await page.keyboard.press("Tab");
      await send.focus();
      await expect(send).toBeFocused();
      await expect(system.locator("button:focus-visible")).toHaveCount(1);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Space");
      await expect(send).toBeFocused();
      await back.focus();
      await page.keyboard.press("Tab");
      await expect(
        main.getByRole("button", {
          name: copy.AdminSystem.refresh,
          exact: true,
        }),
      ).toBeFocused();
      expect(attempts).toBe(0);

      const report = await new AxeBuilder({ page })
        .include('section[aria-labelledby="system-email"]')
        .analyze();
      expect(
        report.violations
          .filter(({ impact }) => impact === "critical" || impact === "serious")
          .map(({ id }) => id),
      ).toEqual([]);
    } finally {
      await database.user.update({ where, data: original });
    }
  });
}
