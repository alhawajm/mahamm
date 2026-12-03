import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import {
  eventTemplateCatalogSchema,
  eventTemplateWriteResultSchema,
} from "../../src/lib/event-templates";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P3-05 template editor");
const suffix = randomUUID().slice(0, 8);
const path = "/settings/templates";
const api = "/api/event-templates";
const name = (locale: "en" | "ar") => `Workshop ${locale} ${suffix}`;
const managerId = SEED_IDS.users.yousif;

test.beforeAll(async () => {
  await seedDatabase(database);
});

test.afterAll(async () => {
  await database.template.deleteMany({
    where: { createdById: managerId, nameEn: { in: [name("en"), name("ar")] } },
  });
  await database.$disconnect();
});

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: creates and updates a template through Settings`, async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const phone = locale === "ar";
    const wording = phone ? ar.EventTemplates : en.EventTemplates;
    const context = await browser.newContext({
      baseURL: fixtureOrigin,
      viewport: phone
        ? { width: 375, height: 844 }
        : { width: 1440, height: 1000 },
      hasTouch: phone,
      isMobile: phone,
      reducedMotion: "reduce",
    });
    const original = await database.user.findUniqueOrThrow({
      where: { id: managerId },
      select: { locale: true, theme: true, updatedAt: true },
    });
    const activate = (control: Locator) =>
      phone ? control.tap() : control.press("Enter");
    try {
      await database.user.update({
        where: { id: managerId },
        data: { locale, theme: phone ? "DARK" : "LIGHT" },
      });
      await signInTaskPersona(context.request, "yousif");
      const page = await context.newPage();
      const [, settingsPage] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.ok() &&
            new URL(response.url()).pathname === "/api/capture/context",
          { timeout: 60_000 },
        ),
        page.goto("/settings", {
          waitUntil: "domcontentloaded",
          timeout: 60_000,
        }),
      ]);
      expect(settingsPage?.status()).toBe(200);
      const entry = page.getByRole("link", {
        name: wording.title,
        exact: true,
      });
      await expect(entry).toHaveAttribute("href", path);
      await Promise.all([
        page.waitForURL(path, { timeout: 60_000 }),
        activate(entry),
      ]);
      const screen = page.locator("[data-event-templates]");
      const add = screen.getByRole("button", { name: wording.newTemplate });
      await activate(add);
      const draft = page.getByRole("dialog", { name: wording.newTemplate });
      await expect(draft).toBeVisible();
      await draft.getByLabel(wording.nameEn).fill(name(locale));
      const nameAr = `ورشة عمل ${suffix} ${locale}`;
      await draft.getByLabel(wording.nameAr).fill(nameAr);
      await draft.getByLabel(wording.taskTitle).fill("Confirm space");
      await draft.getByLabel(wording.offset, { exact: true }).fill("-14");
      await draft
        .getByLabel(wording.checklist)
        .fill("Check access\nConfirm seating");
      const created = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === api,
        { timeout: 60_000 },
      );
      await activate(draft.getByRole("button", { name: wording.save }));
      const firstResponse = await created;
      expect(firstResponse.status()).toBe(201);
      const first = eventTemplateWriteResultSchema.parse(
        await firstResponse.json(),
      );
      await expect(draft).toHaveCount(0);
      await expect(add).toBeFocused();

      const saved = screen.getByRole("button", {
        name: new RegExp(phone ? nameAr : name(locale)),
      });
      await activate(saved);
      const editor = page.getByRole("dialog", { name: wording.editTemplate });
      await expect(editor).toBeVisible();
      await activate(
        editor.locator("summary").filter({ hasText: "Confirm space" }),
      );
      await editor.getByLabel(wording.taskTitle).fill("Confirm accessibility");
      const { violations } = await new AxeBuilder({ page })
        .include('[role="dialog"]')
        .analyze();
      expect(violations).toEqual([]);
      const updated = page.waitForResponse(
        (response) =>
          response.request().method() === "PATCH" &&
          new URL(response.url()).pathname === `${api}/${first.template.id}`,
        { timeout: 60_000 },
      );
      await activate(editor.getByRole("button", { name: wording.save }));
      const secondResponse = await updated;
      expect(secondResponse.status()).toBe(200);
      const second = eventTemplateWriteResultSchema.parse(
        await secondResponse.json(),
      );
      expect(second.revision).not.toBe(first.revision);
      expect(second.template.items).toEqual([
        { ...first.template.items[0], title: "Confirm accessibility" },
      ]);
      await expect(editor).toHaveCount(0);
      await expect(saved).toBeFocused();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(phone ? 375 : 1440);
    } finally {
      await context.close();
      await database.user.update({ where: { id: managerId }, data: original });
    }
  });
}

test("a member can read the catalog while Settings keeps editor access scoped", async ({
  request,
}) => {
  await signInTaskPersona(request, "noor");
  const response = await request.get(api);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const catalog = eventTemplateCatalogSchema.parse(await response.json());
  expect(catalog.actorId).toBe(SEED_IDS.users.noor);
  expect(catalog.templates[0].items).toHaveLength(17);
  expect((await request.get(path)).status()).toBe(403);
});
