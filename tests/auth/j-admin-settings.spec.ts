import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import { adminSettingsActorHeader } from "../../src/lib/admin-settings";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P1-12 administration Settings");
const adminId = SEED_IDS.users.mohamed;
const adminPath = "/settings/admin";
const usersPath = `${adminPath}/users`;
const departmentsPath = `${adminPath}/departments`;
const usersEndpoint = "/api/admin/settings/users";
const departmentsEndpoint = "/api/admin/settings/departments";
const clockHeaders = { "x-mahamm-test-now": SEED_REFERENCE_ISO };
const adminPreferences = {
  locale: true,
  theme: true,
  updatedAt: true,
} as const;
const mutableMemberFields = {
  ...adminPreferences,
  role: true,
  departmentId: true,
  active: true,
} as const;

async function loadAdminScreen(page: Page, path: string) {
  const [, document] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/notifications/unread" &&
        response.ok(),
      { timeout: 25_000 },
    ),
    page.goto(path, { waitUntil: "load" }),
  ]);
  expect(document?.status()).toBe(200);
}

async function saveWithKeyboard(
  page: Page,
  submit: Locator,
  endpoint: string,
  method: "POST" | "PATCH",
  status: 200 | 201,
) {
  await expect(submit).toBeEnabled();
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === endpoint &&
        response.request().method() === method,
      { timeout: 20_000 },
    ),
    submit.press("Enter"),
  ]);
  expect(response.status()).toBe(status);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.request().headers()[adminSettingsActorHeader]).toBe(adminId);
}

async function pickWithKeyboard(page: Page, select: Locator, choice: string) {
  await select.press("Enter");
  await page.getByRole("option", { name: choice, exact: true }).press("Enter");
  await expect(select).toHaveText(choice);
}

async function expectAccessible(page: Page, selector: string) {
  const { violations } = await new AxeBuilder({ page })
    .include(selector)
    .analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

test.describe("P1-12 Users & roles and Departments", () => {
  test.beforeAll(async () => {
    await seedDatabase(database);
  });

  test.afterAll(async () => {
    await database.$disconnect();
  });

  for (const variant of [
    {
      locale: "en",
      theme: "LIGHT",
      width: 1440,
      height: 1000,
      persona: "ali",
      copy: en,
    },
    {
      locale: "ar",
      theme: "DARK",
      width: 375,
      height: 844,
      persona: "yousif",
      copy: ar,
    },
  ] as const) {
    const { locale, theme, width, height, persona, copy } = variant;
    const viewport = { width, height };

    test(`${locale}/${width}: administration saves changes and enforces them on the next request`, async ({
      browser,
      page,
    }) => {
      const targetId = SEED_IDS.users[persona];
      const originalAdmin = await database.user.findUniqueOrThrow({
        where: { id: adminId },
        select: adminPreferences,
      });
      const { email, ...originalTarget } =
        await database.user.findUniqueOrThrow({
          where: { id: targetId },
          select: { ...mutableMemberFields, email: true },
        });
      const suffix = randomUUID().slice(0, 8);
      const departmentSlug = `coordination-qa-${suffix}`;
      const departmentNames = {
        nameEn: `Coordination QA ${suffix}`,
        nameAr: `التنسيق التجريبي ${suffix}`,
      };
      const renamed = {
        nameEn: `Operations QA ${suffix}`,
        nameAr: `العمليات التجريبية ${suffix}`,
      };
      const departments = copy.DepartmentsSettings;
      const users = copy.AdminSettings;
      const targetContext = await browser.newContext({
        baseURL: fixtureOrigin,
        viewport,
      });

      try {
        await database.user.updateMany({
          where: { id: { in: [adminId, targetId] } },
          data: { locale, theme },
        });
        await signInTaskPersona(targetContext.request, persona);
        const target = await targetContext.newPage();
        const targetMain = target.getByRole("main");
        for (const path of [usersPath, departmentsPath]) {
          const denied = await target.goto(path, {
            waitUntil: "domcontentloaded",
          });
          expect(denied?.status()).toBe(403);
          await expect(
            targetMain.getByRole("heading", {
              name: copy.Pages.forbiddenTitle,
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            targetMain.getByText(copy.Pages.forbiddenDescription, {
              exact: true,
            }),
          ).toBeVisible();
          const back = targetMain.getByRole("link", {
            name: copy.Pages.back,
            exact: true,
          });
          await expect(back).toHaveAttribute("href", "/");
          await back.focus();
          await expect(back).toBeFocused();
        }
        await expectAccessible(target, "main");

        await signInTaskPersona(page.request, "mohamed");
        await page.setViewportSize(viewport);
        await page.setExtraHTTPHeaders(clockHeaders);
        expect(
          (
            await page.goto(adminPath, { waitUntil: "domcontentloaded" })
          )?.status(),
        ).toBe(200);
        const main = page.getByRole("main");
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.locator("html")).toHaveAttribute(
          "dir",
          locale === "ar" ? "rtl" : "ltr",
        );
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          theme.toLowerCase(),
        );
        await expect(
          main.getByRole("link", { name: users.departments, exact: true }),
        ).toHaveAttribute("href", departmentsPath);
        await expect(
          main.getByRole("link", { name: users.users, exact: true }),
        ).toHaveAttribute("href", usersPath);
        await loadAdminScreen(page, departmentsPath);
        await expect(
          main.getByRole("heading", { name: departments.title, exact: true }),
        ).toBeVisible();

        const add = main.getByRole("button", {
          name: departments.addTitle,
          exact: true,
        });
        await add.press("Enter");
        const createDialog = page.getByRole("dialog", {
          name: departments.addTitle,
          exact: true,
        });
        const createEnglish = createDialog.getByLabel(departments.nameEn, {
          exact: true,
        });
        const createArabic = createDialog.getByLabel(departments.nameAr, {
          exact: true,
        });
        await expect(
          locale === "ar" ? createArabic : createEnglish,
        ).toBeFocused();
        await createEnglish.fill(departmentNames.nameEn);
        await createArabic.fill(departmentNames.nameAr);
        await saveWithKeyboard(
          page,
          createDialog.getByRole("button", {
            name: departments.save,
            exact: true,
          }),
          departmentsEndpoint,
          "POST",
          201,
        );
        await expect(createDialog).toBeHidden();
        await expect(add).toBeFocused();

        const created = await database.department.findUniqueOrThrow({
          where: { slug: departmentSlug },
          select: { id: true, nameEn: true, nameAr: true },
        });
        expect(created).toMatchObject(departmentNames);
        const departmentButton = (names: typeof departmentNames) =>
          main.getByRole("button", {
            name: departments.editName.replace(
              "{name}",
              locale === "ar" ? names.nameAr : names.nameEn,
            ),
            exact: true,
          });
        await departmentButton(departmentNames).press("Enter");
        const editDepartment = page.getByRole("dialog", {
          name: departments.editTitle,
          exact: true,
        });
        await editDepartment
          .getByLabel(departments.nameEn, { exact: true })
          .fill(renamed.nameEn);
        await editDepartment
          .getByLabel(departments.nameAr, { exact: true })
          .fill(renamed.nameAr);
        await saveWithKeyboard(
          page,
          editDepartment.getByRole("button", {
            name: departments.save,
            exact: true,
          }),
          `${departmentsEndpoint}/${created.id}`,
          "PATCH",
          200,
        );
        await expect(editDepartment).toBeHidden();
        await expect(departmentButton(renamed)).toBeFocused();
        await expect(departmentButton(renamed)).toContainText(renamed.nameEn);
        await expect(departmentButton(renamed)).toContainText(renamed.nameAr);
        await expect(
          main.getByRole("status").filter({ hasText: departments.saved }),
        ).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);

        await expect(
          main.getByRole("link", { name: departments.back, exact: true }),
        ).toHaveAttribute("href", adminPath);
        await loadAdminScreen(page, usersPath);
        const targetRow = main.getByRole("button").filter({ hasText: email });
        await expect(targetRow).toContainText(users.roles[originalTarget.role]);
        await targetRow.press("Enter");
        const editUser = page.getByRole("dialog", {
          name: users.editUser,
          exact: true,
        });
        const role = editUser.getByRole("combobox", {
          name: users.role,
          exact: true,
        });
        const department = editUser.getByRole("combobox", {
          name: users.department,
          exact: true,
        });
        const active = editUser.getByRole("switch", {
          name: users.active,
          exact: true,
        });
        const saveUser = editUser.getByRole("button", {
          name: users.save,
          exact: true,
        });
        await expect(active).toBeChecked();
        await expectAccessible(page, '[role="dialog"]');
        await pickWithKeyboard(page, role, users.roles.ADMIN);
        await pickWithKeyboard(
          page,
          department,
          locale === "ar" ? renamed.nameAr : renamed.nameEn,
        );
        await saveWithKeyboard(
          page,
          saveUser,
          `${usersEndpoint}/${targetId}`,
          "PATCH",
          200,
        );
        await expect(editUser).toBeHidden();
        await expect(targetRow).toBeFocused();
        await expect(targetRow).toContainText(users.roles.ADMIN);
        await expect(
          main.getByText(users.saved, { exact: true }),
        ).toBeVisible();

        for (const path of [usersPath, departmentsPath]) {
          expect(
            (await target.request.get(path, { maxRedirects: 0 })).status(),
          ).toBe(200);
        }
        expect(
          (
            await target.goto("/settings", { waitUntil: "domcontentloaded" })
          )?.status(),
        ).toBe(200);
        await expect(
          targetMain.getByText(
            locale === "ar" ? renamed.nameAr : renamed.nameEn,
            { exact: true },
          ),
        ).toBeVisible();

        await targetRow.press("Enter");
        await expect(role).toHaveText(users.roles.ADMIN);
        await active.press("Space");
        await expect(active).not.toBeChecked();
        await saveWithKeyboard(
          page,
          saveUser,
          `${usersEndpoint}/${targetId}`,
          "PATCH",
          200,
        );
        await expect(editUser).toBeHidden();
        await expect(
          targetRow.getByText(users.inactive, { exact: true }),
        ).toBeVisible();
        const revoked = await target.request.get(usersPath, {
          maxRedirects: 0,
        });
        expect(revoked.status()).toBe(307);
        expect(
          new URL(revoked.headers().location, fixtureOrigin).pathname,
        ).toBe("/sign-in");
        expect(
          await database.user.findUniqueOrThrow({
            where: { id: targetId },
            select: mutableMemberFields,
          }),
        ).toMatchObject({
          role: "ADMIN",
          active: false,
          departmentId: created.id,
        });
      } finally {
        try {
          await targetContext.close();
        } finally {
          await database.$transaction([
            database.user.update({
              where: { id: targetId },
              data: originalTarget,
            }),
            database.user.update({
              where: { id: adminId },
              data: originalAdmin,
            }),
            database.department.deleteMany({ where: { slug: departmentSlug } }),
          ]);
        }
      }
    });
  }
});
