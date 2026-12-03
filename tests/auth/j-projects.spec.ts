import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type Route,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import {
  PrismaClient,
  type Prisma,
  type User,
} from "../../src/generated/prisma/client";
import { fixedClock, systemClock } from "../../src/lib/clock";
import { projectDtoSchema } from "../../src/lib/projects";
import { deleteProject } from "../../src/server/services/projects";
import { deleteTask } from "../../src/server/services/tasks";

const origin = "http://localhost:3104";
const prefix = `journey-projects-${randomUUID()}`;
type Locale = "en" | "ar";
type Theme = "LIGHT" | "DARK";

function requireTestDatabase(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (value) {
    try {
      const url = new URL(value);
      if (
        ["postgres:", "postgresql:"].includes(url.protocol) &&
        decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
      )
        return value;
    } catch {
      // Configuration failures never disclose connection strings.
    }
  }
  throw new Error("Project journeys require a dedicated PostgreSQL _test URL.");
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5_000,
  }),
  log: [],
  errorFormat: "minimal",
});
const projectIds = new Set<string>();
let originalAli: User;
let initialProjects = 0;
let initialTasks = 0;
let sequence = 0;

function messages(locale: Locale) {
  return locale === "ar" ? ar : en;
}
function headers() {
  return { Origin: origin };
}
async function signIn(request: APIRequestContext) {
  const csrfResponse = await request.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf: unknown = await csrfResponse.json();
  if (
    !csrf ||
    typeof csrf !== "object" ||
    !("csrfToken" in csrf) ||
    typeof csrf.csrfToken !== "string" ||
    !csrf.csrfToken
  )
    throw new Error("Fixture sign-in did not return CSRF data.");
  const response = await request.post("/api/auth/callback/test-persona", {
    headers: { Origin: origin, "X-Auth-Return-Redirect": "1" },
    form: { persona: "ali", csrfToken: csrf.csrfToken, callbackUrl: origin },
    maxRedirects: 0,
  });
  expect(response.status()).toBeLessThan(500);
  const destination: unknown = await response.json();
  if (
    !destination ||
    typeof destination !== "object" ||
    !("url" in destination) ||
    typeof destination.url !== "string"
  )
    throw new Error("Fixture sign-in did not return a destination.");
  const url = new URL(destination.url, origin);
  expect(url.origin).toBe(origin);
  expect(url.searchParams.get("error")).toBeNull();
}
async function preferences(locale: Locale, theme: Theme = "LIGHT") {
  await database.user.update({
    where: { id: SEED_IDS.users.ali },
    data: { locale, theme, onboardedAt: new Date("2026-10-28T07:00:00.000Z") },
  });
}
async function restorePreferences() {
  if (!originalAli) return;
  await database.user.update({
    where: { id: originalAli.id },
    data: {
      locale: originalAli.locale,
      theme: originalAli.theme,
      onboardedAt: originalAli.onboardedAt,
      updatedAt: originalAli.updatedAt,
    },
  });
}
async function create(
  request: APIRequestContext,
  label: string,
  input: Record<string, unknown> = {},
) {
  const response = await request.post("/api/projects", {
    headers: headers(),
    data: { name: `${prefix}-${sequence++}-${label}`, ...input },
  });
  expect(response.status()).toBe(201);
  const project = projectDtoSchema.parse(await response.json());
  expect(project.name.startsWith(prefix)).toBe(true);
  expect(project.owner.id).toBe(input.ownerId ?? SEED_IDS.users.ali);
  projectIds.add(project.id);
  return project;
}
async function task(
  projectId: string,
  label: string,
  extra: Partial<Prisma.TaskUncheckedCreateInput> = {},
) {
  return database.task.create({
    data: {
      id: `${prefix}-task-${sequence++}`,
      title: `${prefix}-${label}`,
      projectId,
      creatorId: SEED_IDS.users.ali,
      requesterId: SEED_IDS.users.ali,
      ownerId: SEED_IDS.users.ali,
      dueDate: new Date("2099-12-31T00:00:00.000Z"),
      acceptance: "ACCEPTED",
      ...extra,
    },
  });
}
async function cleanup() {
  let recovered = false;
  try {
    const tasks = await database.task.findMany({
      where: { id: { startsWith: prefix } },
      select: { id: true, creatorId: true, createdAt: true },
    });
    for (const item of tasks) {
      const actor = await database.user.findUniqueOrThrow({
        where: { id: item.creatorId },
        select: { id: true, role: true, active: true },
      });
      await deleteTask(database, actor, item.id, fixedClock(item.createdAt));
    }
    const projects = await database.project.findMany({
      where: {
        OR: [{ id: { in: [...projectIds] } }, { name: { startsWith: prefix } }],
      },
      select: { id: true },
    });
    const actor = await database.user.findUniqueOrThrow({
      where: { id: SEED_IDS.users.mohamed },
      select: { id: true, role: true, active: true },
    });
    for (const item of projects)
      await deleteProject(database, actor, item.id, systemClock);
  } catch {
    recovered = true;
  } finally {
    const tasks = await database.task.deleteMany({
      where: { id: { startsWith: prefix } },
    });
    const projects = await database.project.deleteMany({
      where: { name: { startsWith: prefix } },
    });
    recovered ||= tasks.count > 0 || projects.count > 0;
    await database.user.deleteMany({ where: { id: { startsWith: prefix } } });
    await database.department.deleteMany({
      where: { id: { startsWith: prefix } },
    });
    projectIds.clear();
    await restorePreferences();
    expect(await database.project.count()).toBe(initialProjects);
    expect(await database.task.count()).toBe(initialTasks);
  }
  expect(recovered, "Journey fixtures should clean up through services.").toBe(
    false,
  );
}
function projectRow(page: Page, id: string) {
  return page.locator(`#project-row-${id}`);
}
async function menu(page: Page, id: string, label: string) {
  const trigger = page.locator(`#project-more-${id}`);
  await trigger.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: label, exact: true }).click();
}
async function choose(page: Page, id: string, label: string) {
  await page.locator(`#${id}`).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}
async function filters(page: Page, locale: Locale) {
  const trigger = page.getByRole("button", {
    name: messages(locale).Projects.filters,
    exact: true,
  });
  if ((await trigger.getAttribute("aria-expanded")) !== "true")
    await trigger.click();
}
async function applyFilters(page: Page, locale: Locale) {
  await page
    .getByRole("dialog", {
      name: messages(locale).Projects.filters,
      exact: true,
    })
    .getByRole("button", {
      name: messages(locale).Projects.applyFilters,
      exact: true,
    })
    .click();
}
async function accessible(page: Page, locale: Locale) {
  await expect(page).toHaveTitle(messages(locale).App.name);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}
async function fits(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}
async function capture(page: Page, name: string) {
  if (process.env.UPDATE_PROJECT_SCREENSHOTS !== "1") return;
  const folder = resolve("design/.local/p1-02b");
  await mkdir(folder, { recursive: true });
  await page.evaluate(async () => document.fonts.ready);
  await page.screenshot({
    path: resolve(folder, `${name}.png`),
    fullPage: true,
    animations: "disabled",
  });
}
function response(page: Page, pathname: string, method: string) {
  return page.waitForResponse(
    (result) =>
      new URL(result.url()).pathname === pathname &&
      result.request().method() === method,
  );
}
function unavailable(route: Route) {
  return route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({
      error: { code: "UNAVAILABLE", messageKey: "ProjectErrors.unavailable" },
    }),
  });
}

test.describe("Projects list and work journeys", () => {
  test.beforeAll(async ({ browser }) => {
    // Allow cold route compilation in setup without changing journey budgets.
    test.setTimeout(180_000);
    await seedDatabase(database);
    originalAli = await database.user.findUniqueOrThrow({
      where: { id: SEED_IDS.users.ali },
    });
    initialProjects = await database.project.count();
    initialTasks = await database.task.count();
    const context = await browser.newContext({ baseURL: origin });
    try {
      await preferences("en");
      await signIn(context.request);
      const warm = await create(context.request, "warm-routes");
      await context.request.get(`/api/projects/${warm.id}`);
      await context.request.post(`/api/projects/${warm.id}/pin`, {
        headers: headers(),
        data: { pinned: false },
      });
      await context.request.post(`/api/projects/${warm.id}/archive`, {
        headers: headers(),
        data: { archived: false },
      });
      // Cold development compilation belongs to fixture setup, outside journeys.
      const page = await context.newPage();
      await page.goto("/projects");
      await expect(page.locator("#projects-heading")).toBeVisible();
      await page.goto(`/projects/${warm.id}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        warm.name,
      );
    } finally {
      await context.close();
      await cleanup();
    }
  });
  test.afterEach(async ({ context }) => {
    await context.setOffline(false);
    await cleanup();
  });
  test.afterAll(async () => {
    await database.$disconnect();
  });

  for (const locale of ["en", "ar"] as const) {
    for (const theme of ["LIGHT", "DARK"] as const) {
      for (const width of [375, 1440]) {
        test(`${locale}/${theme}/${width}: list, work and a simple keyboard form remain accessible`, async ({
          context,
          page,
        }) => {
          const t = messages(locale).Projects;
          await preferences(locale, theme);
          await signIn(context.request);
          await page.setViewportSize({ width, height: 1000 });
          const project = await create(context.request, "layout", {
            name: `${prefix}-${locale === "ar" ? "مشروع بتفاصيل طويلة للفريق" : "A long project name for the team"} ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ`,
          });
          await task(
            project.id,
            locale === "ar"
              ? "مهمة باللغة العربية"
              : "Task with mixed العربية content",
          );
          const errors: string[] = [];
          page.on("pageerror", (error) => errors.push(error.message));
          await page.goto("/projects");
          await expect(page.locator("html")).toHaveAttribute("lang", locale);
          await expect(page.locator("html")).toHaveAttribute(
            "dir",
            locale === "ar" ? "rtl" : "ltr",
          );
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            theme.toLowerCase(),
          );
          await expect(projectRow(page, project.id)).toBeVisible();
          await fits(page);
          await accessible(page, locale);
          await capture(page, `list-${locale}-${theme.toLowerCase()}-${width}`);

          const createButton = page.getByRole("button", {
            name: t.newProject,
            exact: true,
          });
          for (const button of [
            createButton,
            page.locator(`#project-pin-${project.id}`),
            page.locator(`#project-more-${project.id}`),
          ]) {
            const bounds = await button.boundingBox();
            expect(bounds?.width).toBeGreaterThanOrEqual(44);
            expect(bounds?.height).toBeGreaterThanOrEqual(44);
          }
          await createButton.focus();
          await page.keyboard.press("Enter");
          const dialog = page.getByRole("dialog", {
            name: t.createTitle,
            exact: true,
          });
          await expect(dialog).toBeVisible();
          await expect(page.locator("#project-name")).toBeFocused();
          await expect(page.locator("#project-name")).toHaveAttribute(
            "dir",
            "auto",
          );
          await expect(dialog.getByRole("textbox")).toHaveCount(1);
          await page.keyboard.press("Shift+Tab");
          await expect(dialog.locator(":focus")).toHaveCount(1);
          await page.keyboard.press("Tab");
          await expect(page.locator("#project-name")).toBeFocused();
          await accessible(page, locale);
          await page.keyboard.press("Escape");
          await expect(dialog).toBeHidden();
          await expect(createButton).toBeFocused();

          await projectRow(page, project.id)
            .getByRole("link", { name: project.name, exact: true })
            .focus();
          await page.keyboard.press("Enter");
          await expect(page.getByRole("heading", { level: 1 })).toHaveText(
            project.name,
          );
          await expect(page.locator("#project-tasks")).toContainText(
            `${prefix}-${locale === "ar" ? "مهمة باللغة العربية" : "Task with mixed العربية content"}`,
          );
          await expect(
            page.locator("#project-progress").getByRole("progressbar"),
          ).toHaveAttribute("aria-valuenow", "0");
          await fits(page);
          await accessible(page, locale);
          await capture(page, `work-${locale}-${theme.toLowerCase()}-${width}`);
          const more = page.locator(`#project-more-${project.id}`);
          await more.focus();
          await page.keyboard.press("Enter");
          await expect(
            page.getByRole("menuitem", { name: t.edit, exact: true }),
          ).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(more).toBeFocused();
          expect(errors).toEqual([]);
        });
      }
    }

    test(`${locale}: create, edit, pin, archive, restore and delete keep navigation current`, async ({
      context,
      page,
    }) => {
      const t = messages(locale).Projects;
      await preferences(locale);
      await signIn(context.request);
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto("/projects");
      await page
        .getByRole("button", { name: t.newProject, exact: true })
        .click();
      const name = `${prefix}-${locale}-created-in-form`;
      await page.locator("#project-name").fill(name);
      const saved = response(page, "/api/projects", "POST");
      await page.locator("#project-form-save").click();
      const project = projectDtoSchema.parse(await (await saved).json());
      projectIds.add(project.id);
      await expect(page).toHaveURL(`${origin}/projects/${project.id}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      await expect(page.getByText(t.noTasks, { exact: true })).toBeVisible();
      await menu(page, project.id, t.edit);
      const edit = page.getByRole("dialog", { name: t.editTitle, exact: true });
      await expect(edit).toBeVisible();
      await page.locator("#project-name").fill(`${name}-edited`);
      await page.locator("#project-details-toggle > summary").click();
      const description =
        locale === "ar"
          ? "تفاصيل واضحة للفريق."
          : "Clear context for the team.";
      await page.locator("#project-description").fill(description);
      await choose(page, "project-type", t.types.EVENT);
      await page.locator("#project-event-date").fill("2099-12-29");
      await page
        .locator(`#project-department-${SEED_IDS.departments.technology}`)
        .click();
      const updated = response(page, `/api/projects/${project.id}`, "PATCH");
      await page.locator("#project-form-save").click();
      expect((await updated).status()).toBe(200);
      await expect(edit).toBeHidden();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `${name}-edited`,
      );
      await expect(page.locator("#main-content")).toContainText(description);
      const pinned = response(page, `/api/projects/${project.id}/pin`, "POST");
      await page.locator(`#project-pin-${project.id}`).click();
      expect((await pinned).status()).toBe(200);
      await expect(page.locator(`#project-pin-${project.id}`)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(
        page.locator(`aside a[href="/projects/${project.id}"]`),
      ).toBeVisible();
      const archived = response(
        page,
        `/api/projects/${project.id}/archive`,
        "POST",
      );
      await menu(page, project.id, t.archive);
      expect((await archived).status()).toBe(200);
      await expect(page.getByText(t.archived, { exact: true })).toBeVisible();
      await expect(
        page.locator(`aside a[href="/projects/${project.id}"]`),
      ).toHaveCount(0);
      await page
        .locator("#main-content")
        .getByRole("link", { name: t.backToProjects, exact: true })
        .click();
      await expect(projectRow(page, project.id)).toBeHidden();
      await page.locator("#project-archived-toggle").click();
      await expect(projectRow(page, project.id)).toBeVisible();
      const restored = response(
        page,
        `/api/projects/${project.id}/archive`,
        "POST",
      );
      await menu(page, project.id, t.restore);
      expect((await restored).status()).toBe(200);
      await expect(projectRow(page, project.id)).toBeVisible();
      await expect(page.locator(`#project-pin-${project.id}`)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await projectRow(page, project.id)
        .getByRole("link", { name: `${name}-edited`, exact: true })
        .click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        `${name}-edited`,
      );
      await menu(page, project.id, t.delete);
      const confirm = page.getByRole("dialog", {
        name: t.deleteTitle,
        exact: true,
      });
      await expect(confirm).toBeVisible();
      await expect(
        confirm.getByRole("button", { name: t.cancel, exact: true }),
      ).toBeFocused();
      const removed = response(page, `/api/projects/${project.id}`, "DELETE");
      await confirm
        .getByRole("button", { name: t.deleteConfirm, exact: true })
        .click();
      expect((await removed).status()).toBe(200);
      await expect(page).toHaveURL(`${origin}/projects`);
      await expect(projectRow(page, project.id)).toHaveCount(0);
      await expect(
        page.locator(`aside a[href="/projects/${project.id}"]`),
      ).toHaveCount(0);
      expect(
        await database.project.findUnique({ where: { id: project.id } }),
      ).toBeNull();
    });

    test(`${locale}: deleting from a filtered list preserves filters and refreshes sidebar pins`, async ({
      context,
      page,
    }) => {
      const t = messages(locale).Projects;
      await preferences(locale);
      await signIn(context.request);
      const project = await create(
        context.request,
        `${locale}-filtered-delete`,
      );
      expect(
        (
          await context.request.post(`/api/projects/${project.id}/pin`, {
            headers: headers(),
            data: { pinned: true },
          })
        ).status(),
      ).toBe(200);
      const destination = `${origin}/projects?mine=true&type=STANDARD`;
      await page.goto(destination);
      await expect(projectRow(page, project.id)).toBeVisible();
      await expect(
        page.locator(`aside a[href="/projects/${project.id}"]`),
      ).toBeVisible();
      await menu(page, project.id, t.delete);
      const confirm = page.getByRole("dialog", {
        name: t.deleteTitle,
        exact: true,
      });
      const removed = response(page, `/api/projects/${project.id}`, "DELETE");
      await confirm
        .getByRole("button", { name: t.deleteConfirm, exact: true })
        .click();
      expect((await removed).status()).toBe(200);
      await expect(page).toHaveURL(destination);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(t.title);
      await expect(page.getByText(t.noResults, { exact: true })).toBeVisible();
      await expect(
        page.getByText(t.filter.mine, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(t.types.STANDARD, { exact: true }),
      ).toBeVisible();
      await expect(
        page.locator(`aside a[href="/projects/${project.id}"]`),
      ).toHaveCount(0);
      expect(
        await database.project.findUnique({ where: { id: project.id } }),
      ).toBeNull();
      await accessible(page, locale);
    });

    test(`${locale}: filters preserve project totals and hide private and unaccepted work`, async ({
      context,
      page,
    }) => {
      const t = messages(locale).Projects;
      await preferences(locale);
      await signIn(context.request);
      const department = await database.department.create({
        data: {
          id: `${prefix}-department`,
          slug: `${prefix}-department`,
          nameEn: "Journey department",
          nameAr: "قسم التجربة",
        },
      });
      const project = await create(context.request, `${locale}-filtered`, {
        type: "EVENT",
        departmentIds: [department.id],
        eventDate: "2099-12-29",
      });
      const other = await create(context.request, `${locale}-other`);
      const othersProject = await create(
        context.request,
        `${locale}-other-owner`,
        {
          type: "EVENT",
          departmentIds: [department.id],
          ownerId: SEED_IDS.users.sara,
        },
      );
      const former = await database.user.create({
        data: {
          id: `${prefix}-former`,
          microsoftOid: randomUUID(),
          email: `${prefix}-former@example.invalid`,
          nameEn: "Historic helper",
          nameAr: "مساعد سابق",
          active: false,
        },
      });
      const hidden = await database.user.create({
        data: {
          id: `${prefix}-hidden`,
          microsoftOid: randomUUID(),
          email: `${prefix}-hidden@example.invalid`,
          nameEn: "Hidden helper",
          nameAr: "مساعد مخفي",
        },
      });
      const completed = await task(project.id, "completed", {
        status: "DONE",
        completedAt: new Date("2026-10-28T07:00:00.000Z"),
      });
      const open = await task(project.id, "later", {
        helpers: { create: { userId: former.id } },
      });
      const blocked = await task(project.id, "blocked", {
        ownerId: SEED_IDS.users.sara,
        status: "IN_PROGRESS",
        isBlocked: true,
        blockedReason: "Fixture dependency",
        blockedSince: new Date("2026-10-28T07:00:00.000Z"),
        dueDate: new Date("2020-01-01T00:00:00.000Z"),
      });
      const privateTask = await task(project.id, "private", {
        ownerId: SEED_IDS.users.sara,
        creatorId: SEED_IDS.users.sara,
        requesterId: SEED_IDS.users.sara,
        isPrivate: true,
        helpers: { create: { userId: hidden.id } },
      });
      const pending = await task(project.id, "pending", {
        ownerId: SEED_IDS.users.noor,
        acceptance: "PENDING",
        dueDate: null,
      });
      await page.goto("/projects");
      await filters(page, locale);
      await choose(
        page,
        "project-department-filter",
        locale === "ar" ? department.nameAr : department.nameEn,
      );
      await choose(page, "project-type-filter", t.types.EVENT);
      await page.locator("#project-mine-filter").click();
      await applyFilters(page, locale);
      await expect(projectRow(page, project.id)).toBeVisible();
      await expect(projectRow(page, other.id)).toHaveCount(0);
      await expect(projectRow(page, othersProject.id)).toHaveCount(0);
      await projectRow(page, project.id)
        .getByRole("link", { name: project.name, exact: true })
        .click();
      const work = page.locator("#project-tasks");
      const completedRow = work.locator(
        `[data-event-week] [data-task-id="${completed.id}"]`,
      );
      await expect(completedRow).toContainText(completed.title);
      await expect(completedRow).toContainText(messages(locale).Ui.status.DONE);
      await expect(work.locator("[data-event-timeline]")).toBeVisible();
      await expect(work).toContainText(open.title);
      await expect(work).toContainText(blocked.title);
      // Boolean assertions avoid disclosing hidden fixture content in failures.
      expect(
        (await page.locator("#main-content").innerText()).includes(
          privateTask.title,
        ),
      ).toBe(false);
      expect(
        (await page.locator("#main-content").innerText()).includes(
          pending.title,
        ),
      ).toBe(false);
      const people = page.locator("#project-people");
      await expect(
        people.getByRole("img", { name: t.formerMember, exact: true }),
      ).toBeVisible();
      const personNames = () =>
        people
          .getByRole("img")
          .evaluateAll((images) =>
            images.map((image) => image.getAttribute("aria-label")),
          );
      const originalPeople = await personNames();
      expect(originalPeople.includes(hidden.nameEn)).toBe(false);
      expect(originalPeople.includes(hidden.nameAr)).toBe(false);
      const progress = page.locator("#project-progress");
      await expect(progress.getByRole("progressbar")).toHaveAttribute(
        "aria-valuenow",
        "33",
      );
      const originalProgress = await progress.innerText();
      await filters(page, locale);
      await page.locator("#project-blocked-filter").click();
      await applyFilters(page, locale);
      await expect(work).toContainText(blocked.title);
      await expect(work).not.toContainText(open.title);
      await expect(work).not.toContainText(completed.title);
      expect(await personNames()).toEqual(originalPeople);
      expect(await progress.innerText()).toBe(originalProgress);
      await filters(page, locale);
      await page.locator("#project-blocked-filter").click();
      await choose(page, "project-due-filter", t.filter.LATER);
      await applyFilters(page, locale);
      await expect(work).toContainText(open.title);
      await expect(work).not.toContainText(blocked.title);
      await filters(page, locale);
      await choose(page, "project-due-filter", t.filter.allDates);
      await choose(
        page,
        "project-owner-filter",
        locale === "ar" ? "سارة" : "Sara",
      );
      await applyFilters(page, locale);
      await expect(work).toContainText(blocked.title);
      await expect(work).not.toContainText(open.title);
      expect(await personNames()).toEqual(originalPeople);
      expect(await progress.innerText()).toBe(originalProgress);
      await accessible(page, locale);
    });

    test(`${locale}: failed creation and offline editing preserve the draft; optimistic pins roll back`, async ({
      context,
      page,
    }) => {
      const t = messages(locale).Projects;
      await preferences(locale);
      await signIn(context.request);
      const project = await create(context.request, `${locale}-rollback`);
      await page.goto("/projects");
      await page
        .getByRole("button", { name: t.newProject, exact: true })
        .click();
      const draft = `${prefix}-${locale}-preserved-draft`;
      await page.locator("#project-name").fill(draft);
      await page.route("**/api/projects", (route) =>
        route.request().method() === "POST"
          ? unavailable(route)
          : route.continue(),
      );
      const failed = response(page, "/api/projects", "POST");
      await page.locator("#project-form-save").click();
      expect((await failed).status()).toBe(503);
      await expect(
        page.getByRole("dialog", { name: t.createTitle, exact: true }),
      ).toBeVisible();
      await expect(page.locator("#project-name")).toHaveValue(draft);
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: messages(locale).ProjectErrors.unavailable }),
      ).toBeVisible();
      await context.setOffline(true);
      await expect(
        page.getByRole("status").filter({ hasText: t.offline }),
      ).toBeVisible();
      await expect(page.locator("#project-form-save")).toBeDisabled();
      await expect(page.locator("#project-name")).toHaveValue(draft);
      await context.setOffline(false);
      await page.unroute("**/api/projects");
      await expect(page.locator("#project-form-save")).toBeEnabled();
      const saved = response(page, "/api/projects", "POST");
      await page.locator("#project-form-save").click();
      const created = projectDtoSchema.parse(await (await saved).json());
      projectIds.add(created.id);
      await expect(page).toHaveURL(`${origin}/projects/${created.id}`);
      await page.goto(`/projects/${project.id}`);
      // Finish earlier feedback so the pin failure's own Retry can be exercised.
      for (let index = 0; index < 2; index++) {
        const dismiss = page.getByRole("button", {
          name: t.closeToast,
          exact: true,
        });
        if (await dismiss.isVisible()) await dismiss.click();
      }
      let release: () => void = () => undefined;
      let observed: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reached = new Promise<void>((resolve) => {
        observed = resolve;
      });
      await page.route(`**/api/projects/${project.id}/pin`, async (route) => {
        observed();
        await gate;
        await unavailable(route);
      });
      const pin = page.locator(`#project-pin-${project.id}`);
      try {
        await pin.click();
        await reached;
        await expect(pin).toHaveAttribute("aria-pressed", "true");
      } finally {
        release();
      }
      await expect(pin).toHaveAttribute("aria-pressed", "false");
      expect(
        await database.projectPin.count({
          where: { projectId: project.id, userId: SEED_IDS.users.ali },
        }),
      ).toBe(0);
      const feedback = page.locator('[data-tone="error"]');
      await expect(feedback).toContainText(
        messages(locale).ProjectErrors.unavailable,
      );
      await expect(
        feedback.getByRole("button", { name: t.retry, exact: true }),
      ).toBeVisible();
      await page.unroute(`**/api/projects/${project.id}/pin`);
      const pinned = response(page, `/api/projects/${project.id}/pin`, "POST");
      await feedback
        .getByRole("button", { name: t.retry, exact: true })
        .click();
      expect((await pinned).status()).toBe(200);
      await expect(pin).toHaveAttribute("aria-pressed", "true");
    });

    test(`${locale}: filtered loading, error retry, empty results and cached refetch errors stay useful`, async ({
      context,
      page,
    }) => {
      const t = messages(locale).Projects;
      await preferences(locale);
      await signIn(context.request);
      const department = await database.department.create({
        data: {
          id: `${prefix}-empty-department`,
          slug: `${prefix}-empty-department`,
          nameEn: "Empty journey department",
          nameAr: "قسم تجربة فارغ",
        },
      });
      const project = await create(context.request, `${locale}-states`);
      await page.goto("/projects");
      await expect(projectRow(page, project.id)).toBeVisible();
      let release: () => void = () => undefined;
      let observed: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const reached = new Promise<void>((resolve) => {
        observed = resolve;
      });
      await page.route("**/api/projects?*", async (route) => {
        observed();
        await gate;
        await unavailable(route);
      });
      await filters(page, locale);
      try {
        await choose(
          page,
          "project-department-filter",
          locale === "ar" ? department.nameAr : department.nameEn,
        );
        await applyFilters(page, locale);
        await reached;
        await expect(page.locator("#projects-loading")).toBeVisible();
      } finally {
        release();
      }
      const error = page.getByRole("alert").filter({ hasText: t.readError });
      await expect(error).toBeVisible();
      await expect(
        error.getByRole("button", { name: t.retry, exact: true }),
      ).toBeEnabled();
      await page.unroute("**/api/projects?*");
      await error.getByRole("button", { name: t.retry, exact: true }).click();
      await expect(page.getByText(t.noResults, { exact: true })).toBeVisible();
      await page
        .getByRole("button", { name: t.clearFilters, exact: true })
        .first()
        .click();
      await expect(projectRow(page, project.id)).toBeVisible();
      await page.route("**/api/projects", (route) => unavailable(route));
      await context.setOffline(true);
      await context.setOffline(false);
      await expect(error).toBeVisible();
      await expect(projectRow(page, project.id)).toBeVisible();
      await page.unroute("**/api/projects");
      const recovered = response(page, "/api/projects", "GET");
      await error.getByRole("button", { name: t.retry, exact: true }).click();
      expect((await recovered).status()).toBe(200);
      await expect(error).toBeHidden();
      await expect(projectRow(page, project.id)).toBeVisible();
      await fits(page);
    });

    test(`${locale}: access-loss refetch hides cached projects and an empty workspace offers a next step`, async ({
      context,
      page,
    }) => {
      const t = messages(locale).Projects;
      await preferences(locale);
      await signIn(context.request);
      expect(
        (await context.request.get(`/projects/${randomUUID()}`)).status(),
      ).toBe(404);
      const project = await create(context.request, `${locale}-access-loss`);
      await page.goto("/projects");
      await expect(projectRow(page, project.id)).toBeVisible();
      // SSR rows precede hydration; exercise a real control before network events.
      await filters(page, locale);
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("dialog", { name: t.filters, exact: true }),
      ).toBeHidden();
      await page.route("**/api/projects", (route) =>
        route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "FORBIDDEN", messageKey: "ProjectErrors.forbidden" },
          }),
        }),
      );
      const forbidden = response(page, "/api/projects", "GET");
      await context.setOffline(true);
      await expect(
        page.getByRole("status").filter({ hasText: t.offline }),
      ).toBeVisible();
      await context.setOffline(false);
      expect((await forbidden).status()).toBe(403);
      const error = page.getByRole("alert").filter({ hasText: t.readError });
      await expect(error).toContainText(
        messages(locale).ProjectErrors.forbidden,
      );
      await expect(page.locator('[id^="project-row-"]')).toHaveCount(0);
      await page.unroute("**/api/projects");
      await error.getByRole("button", { name: t.retry, exact: true }).click();
      await expect(projectRow(page, project.id)).toBeVisible();
      await expect(error).toBeHidden();

      await page.route("**/api/projects", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ projects: [], departments: [], owners: [] }),
        }),
      );
      const empty = response(page, "/api/projects", "GET");
      await context.setOffline(true);
      await expect(
        page.getByRole("status").filter({ hasText: t.offline }),
      ).toBeVisible();
      await context.setOffline(false);
      expect((await empty).status()).toBe(200);
      await expect(page.getByText(t.emptyTitle, { exact: true })).toBeVisible();
      await expect(
        page.getByText(t.emptyDescription, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: t.newProject, exact: true }),
      ).toBeEnabled();
      await expect(page.locator('[id^="project-row-"]')).toHaveCount(0);
      await accessible(page, locale);
    });
  }
});
