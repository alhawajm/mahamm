import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import { Prisma } from "../../src/generated/prisma/client";
import { adminSettingsActorHeader } from "../../src/lib/admin-settings";
import { adminSystemSchema } from "../../src/lib/admin-system";
import { adminThresholdSettingKeys } from "../../src/lib/admin-thresholds";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P2-11 admin workspace");
const admin = "/settings/admin";
const api = "/api/admin/settings";
const paths = ["holidays", "thresholds", "system"] as const;
const adminId = SEED_IDS.users.mohamed;
const rule = { key: adminThresholdSettingKeys.overdueEscalation };
const previousThreshold = 5;
const nextThreshold = 7;
const date = "2028-06-19";
const movedDate = "2028-06-20";
const dates = { in: [date, movedDate].map(calendarDateToStorage) };

test.beforeAll(async () => {
  await seedDatabase(database);
});

test.afterAll(async () => {
  await database.$disconnect();
});

function adminResponse(
  page: Page,
  path: (typeof paths)[number],
  method: "GET" | "POST" | "PATCH" | "DELETE",
) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `${api}/${path}` &&
      response.request().method() === method,
  );
}

async function checkLayout(page: Page, width: number) {
  expect(
    await page.locator("html").evaluate(({ scrollWidth }) => scrollWidth),
  ).toBeLessThanOrEqual(width);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "critical" || impact === "serious",
    ),
  ).toEqual([]);
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: administration, public holidays, rules and system status`, async ({
    browser,
  }) => {
    test.slow();
    const phone = locale === "ar";
    const copy = phone ? ar : en;
    const viewport = phone
      ? { width: 375, height: 844 }
      : { width: 1440, height: 1000 };
    const theme = phone ? "DARK" : "LIGHT";
    const prefix = `j-admin-workspace-${randomUUID()}`;
    const syntheticDetails = `${prefix}-fixture-only`;
    const suffix = prefix.slice(-8);
    const holiday = {
      nameEn: `Staff holiday ${suffix}`,
      nameAr: `عطلة الفريق ${suffix}`,
    };
    const renamed = {
      nameEn: `Office holiday ${suffix}`,
      nameAr: `عطلة المكتب ${suffix}`,
    };
    const previousRun = {
      id: `${prefix}-overdue`,
      runKey: `${prefix}-overdue`,
      job: "overdue",
      startedAt: new Date("2026-10-28T06:50:00.000Z"),
      finishedAt: new Date("2026-10-28T06:51:00.000Z"),
      ok: false,
      details: { debug: syntheticDetails },
    };
    const nextRun = {
      ...previousRun,
      id: `${prefix}-digest`,
      runKey: `${prefix}-digest`,
      job: "digest",
      startedAt: new Date("2026-10-28T07:00:00.000Z"),
      finishedAt: new Date("2026-10-28T07:01:00.000Z"),
      ok: true,
    };
    const where = { id: adminId };
    const [originalPreferences, originalRule] = await Promise.all([
      database.user.findUniqueOrThrow({
        where,
        select: { locale: true, theme: true, updatedAt: true },
      }),
      database.setting.findUnique({ where: rule }),
    ]);
    const context = await browser.newContext({
      baseURL: fixtureOrigin,
      viewport,
      hasTouch: phone,
      isMobile: phone,
      extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
    });
    try {
      expect(await database.holiday.count({ where: { date: dates } })).toBe(0);
      await database.user.update({ where, data: { locale, theme } });
      await database.setting.upsert({
        where: rule,
        create: { ...rule, value: previousThreshold },
        update: { value: previousThreshold },
      });
      await database.jobRun.create({ data: previousRun });
      await signInTaskPersona(context.request, "mohamed");
      const page = await context.newPage();
      await page.route(
        /\/api\/(?:push\/subscription\/test|admin\/test-email)$/u,
        (route) => route.abort(),
      );
      const main = page.getByRole("main");
      const activate = (control: Locator) =>
        phone ? control.tap() : control.press("Enter");
      const link = (name: string) =>
        main.getByRole("link", { name, exact: true });
      const button = (scope: Locator, name: string) =>
        scope.getByRole("button", { name, exact: true });
      const field = (scope: Locator, name: string) =>
        scope.getByLabel(name, { exact: true });
      const title = (name: string) =>
        main.getByRole("heading", { name, level: 1, exact: true });

      async function open(path: (typeof paths)[number], name: string) {
        await activate(link(name));
        await expect(page).toHaveURL(`${fixtureOrigin}${admin}/${path}`, {
          timeout: 30_000,
        });
        await expect(title(name)).toBeVisible();
      }

      async function back(name: string) {
        await activate(link(name));
        await expect(page).toHaveURL(`${fixtureOrigin}${admin}`, {
          timeout: 30_000,
        });
        await expect(title(copy.Pages.admin.title)).toBeVisible();
      }

      expect((await page.goto(admin))?.status()).toBe(200);
      await expect(title(copy.Pages.admin.title)).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        phone ? "rtl" : "ltr",
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        theme.toLowerCase(),
      );
      for (const [path, name] of [
        ["holidays", copy.AdminHolidays.title],
        ["thresholds", copy.AdminThresholds.title],
        ["system", copy.AdminSystem.title],
      ] as const) {
        await expect(link(name)).toHaveAttribute("href", `${admin}/${path}`);
      }
      await checkLayout(page, viewport.width);

      const labels = copy.AdminHolidays;
      const holidayRow = (name: string) =>
        main.getByRole("button").filter({
          has: page.getByText(name, { exact: true }),
        });
      const [holidaysRead] = await Promise.all([
        adminResponse(page, "holidays", "GET"),
        open("holidays", labels.title),
      ]);
      expect(holidaysRead.status()).toBe(200);
      const add = button(main, labels.add);
      await activate(add);
      const create = page.getByRole("dialog", {
        name: labels.add,
        exact: true,
      });
      const dateInput = field(create, labels.date);
      await expect(dateInput).toBeFocused();
      await dateInput.fill(date);
      await field(create, labels.nameEn).fill(holiday.nameEn);
      await field(create, labels.nameAr).fill(holiday.nameAr);
      const [created] = await Promise.all([
        adminResponse(page, "holidays", "POST"),
        activate(button(create, labels.save)),
      ]);
      expect(created.status()).toBe(201);
      await expect(create).toHaveCount(0);
      await expect(add).toBeFocused();
      await expect(
        database.holiday.findUnique({
          where: { date: calendarDateToStorage(date) },
        }),
      ).resolves.toMatchObject(holiday);

      const createdRow = holidayRow(phone ? holiday.nameAr : holiday.nameEn);
      await activate(createdRow);
      const edit = page.getByRole("dialog", {
        name: labels.editTitle,
        exact: true,
      });
      const editDate = field(edit, labels.date);
      await expect(editDate).toHaveValue(date);
      await editDate.fill(movedDate);
      await field(edit, labels.nameEn).fill(renamed.nameEn);
      await field(edit, labels.nameAr).fill(renamed.nameAr);
      const [edited] = await Promise.all([
        adminResponse(page, "holidays", "PATCH"),
        activate(button(edit, labels.save)),
      ]);
      expect(edited.status()).toBe(200);
      await expect(edit).toHaveCount(0);
      await expect(createdRow).toHaveCount(0);
      await expect(
        database.holiday.findMany({ where: { date: dates } }),
      ).resolves.toEqual([
        { date: calendarDateToStorage(movedDate), ...renamed },
      ]);
      const editedRow = holidayRow(phone ? renamed.nameAr : renamed.nameEn);
      await expect(
        editedRow.locator(`time[datetime="${movedDate}"]`),
      ).toBeVisible();
      await checkLayout(page, viewport.width);

      await activate(editedRow);
      await activate(button(edit, labels.remove));
      const confirmation = page.getByRole("dialog", {
        name: labels.removeTitle,
        exact: true,
      });
      await expect(button(confirmation, labels.keep)).toBeFocused();
      const [removed] = await Promise.all([
        adminResponse(page, "holidays", "DELETE"),
        activate(button(confirmation, labels.remove)),
      ]);
      expect(removed.status()).toBe(200);
      await expect(confirmation).toHaveCount(0);
      await expect(editedRow).toHaveCount(0);
      await expect(add).toBeFocused();
      await expect(
        database.holiday.count({ where: { date: dates } }),
      ).resolves.toBe(0);

      await back(labels.back);
      const rules = copy.AdminThresholds;
      await open("thresholds", rules.title);
      const threshold = main.getByRole("spinbutton", {
        name: rules.fields.overdueEscalation,
        exact: true,
      });
      const save = button(main, rules.save);
      await expect(threshold).toHaveValue(String(previousThreshold));
      await expect(save).toBeDisabled();
      await threshold.fill(String(nextThreshold));
      await expect(save).toBeEnabled();
      const [saved] = await Promise.all([
        adminResponse(page, "thresholds", "PATCH"),
        activate(save),
      ]);
      expect(saved.status()).toBe(200);
      expect(saved.request().postDataJSON()).toMatchObject({
        values: { overdueEscalation: nextThreshold },
      });
      await expect(
        main.getByRole("status").filter({ hasText: rules.saved }),
      ).toBeVisible();
      await expect(threshold).toHaveValue(String(nextThreshold));
      await expect(save).toBeDisabled();
      await expect(
        database.setting.findUniqueOrThrow({ where: rule }),
      ).resolves.toMatchObject({ value: nextThreshold });
      await checkLayout(page, viewport.width);

      await back(rules.back);
      const system = copy.AdminSystem;
      const [firstStatus] = await Promise.all([
        adminResponse(page, "system", "GET"),
        open("system", system.title),
      ]);
      expect(firstStatus.status()).toBe(200);
      const payload = await firstStatus.text();
      expect(payload).not.toContain(syntheticDetails);
      const initialStatus = adminSystemSchema.parse(JSON.parse(payload));
      expect(initialStatus.database).toBe("ok");
      expect(initialStatus.runs).toContainEqual(
        expect.objectContaining({ id: previousRun.id, status: "failed" }),
      );
      const health = main.getByRole("region", {
        name: system.health,
        exact: true,
      });
      await expect(
        health.getByText(system.databaseStates.ok, { exact: true }),
      ).toBeVisible();
      await expect(
        health.getByText(initialStatus.version, { exact: true }),
      ).toBeVisible();
      await expect(
        health.locator(`time[datetime="${initialStatus.startedAt}"]`),
      ).toBeVisible();
      const runs = main.getByRole("region", { name: system.runs, exact: true });
      const runRow = (instant: Date) =>
        runs.getByRole("listitem").filter({
          has: page.locator(`time[datetime="${instant.toISOString()}"]`),
        });
      await expect(
        runRow(previousRun.startedAt).getByText(system.jobs.overdue, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        runRow(previousRun.startedAt).getByText(system.runStates.failed, {
          exact: true,
        }),
      ).toBeVisible();

      await database.jobRun.create({ data: nextRun });
      const refresh = button(main, system.refresh);
      await expect(refresh).toBeEnabled();
      const [refreshed] = await Promise.all([
        adminResponse(page, "system", "GET"),
        activate(refresh),
      ]);
      expect(refreshed.status()).toBe(200);
      const fresh = adminSystemSchema.parse(await refreshed.json());
      expect(
        fresh.runs.filter(({ id }) => id.startsWith(prefix)),
      ).toMatchObject([
        { id: nextRun.id, status: "succeeded" },
        { id: previousRun.id, status: "failed" },
      ]);
      await expect(
        runRow(nextRun.startedAt).getByText(system.jobs.digest, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        runRow(nextRun.startedAt).getByText(system.runStates.succeeded, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(refresh).toBeEnabled();
      await checkLayout(page, viewport.width);
    } finally {
      try {
        await context.close();
      } finally {
        const originalValue =
          originalRule?.value === null ? Prisma.JsonNull : originalRule?.value;
        await Promise.all([
          database.holiday.deleteMany({
            where: {
              date: dates,
              nameEn: { in: [holiday.nameEn, renamed.nameEn] },
            },
          }),
          database.jobRun.deleteMany({
            where: { id: { in: [previousRun.id, nextRun.id] } },
          }),
          database.user.update({ where, data: originalPreferences }),
          originalValue === undefined
            ? database.setting.deleteMany({ where: rule })
            : database.setting.upsert({
                where: rule,
                create: { ...rule, value: originalValue },
                update: { value: originalValue },
              }),
        ]);
      }
    }
  });
}

test("staff cannot open the admin workspace pages or their APIs", async ({
  request,
}) => {
  await signInTaskPersona(request, "ali");
  expect((await request.get(admin, { maxRedirects: 0 })).status()).toBe(403);
  const headers = { [adminSettingsActorHeader]: SEED_IDS.users.ali };
  for (const path of paths) {
    expect(
      (await request.get(`${admin}/${path}`, { maxRedirects: 0 })).status(),
    ).toBe(403);
    const response = await request.get(`${api}/${path}`, { headers });
    expect(response.status()).toBe(403);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(await response.json()).toEqual({
      error: { code: "FORBIDDEN", messageKey: "TaskErrors.forbidden" },
    });
  }
});
