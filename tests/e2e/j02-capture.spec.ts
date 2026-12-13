import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type Response,
  type Route,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import { PrismaClient, type User } from "../../src/generated/prisma/client";
import { captureContextDtoSchema } from "../../src/lib/capture-context";
import { captureReplayHeaders } from "../../src/lib/capture-replay";
import { fixedClock, systemClock } from "../../src/lib/clock";
import { projectDtoSchema, type ProjectDto } from "../../src/lib/projects";
import { taskDtoSchema, type TaskDto } from "../../src/lib/tasks";
import { deleteProject } from "../../src/server/services/projects";
import { deleteTask } from "../../src/server/services/tasks";

const origin = "http://localhost:3104";
const instant = new Date("2026-10-28T07:00:00.000Z");
const prefix = `j02-${randomUUID()}`;
const reviewDirectory = resolve("design/.local/p1-03b");
type Locale = "en" | "ar";
type Theme = "LIGHT" | "DARK";
type Surface = "desktop" | "phone";
type Persona = "ali" | "mohamed";
const actorIds = [SEED_IDS.users.ali, SEED_IDS.users.mohamed];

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
      /* Never expose connection strings in fixture errors. */
    }
  }
  throw new Error("J2 requires a dedicated PostgreSQL _test database.");
}
const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5_000,
  }),
  log: [],
  errorFormat: "minimal",
});
const taskIds = new Set<string>();
const projectIds = new Set<string>();
let originalUsers: User[] = [];
let originalTasks = 0;
let originalProjects = 0;
let sequence = 0;

function messages(locale: Locale) {
  return locale === "ar" ? ar : en;
}
function copy(locale: Locale) {
  return messages(locale).Capture;
}
function headers() {
  return { Origin: origin };
}
function surface(page: Page): Surface {
  return (page.viewportSize()?.width ?? 1440) < 640 ? "phone" : "desktop";
}
function composer(page: Page) {
  const mode = surface(page);
  return {
    mode,
    form: page.locator(`#capture-form-${mode}`),
    input: page.locator(`#capture-input-${mode}`),
    add: page.locator(`#capture-add-${mode}`),
    chips: page.locator(`#capture-chips-${mode}`),
  };
}
function taskRow(page: Page, id: string) {
  return page.locator(`[data-task-id="${id}"]`);
}
function title(label: string) {
  return `${prefix}-${sequence++}-${label}`;
}
function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function signIn(request: APIRequestContext, persona: Persona = "ali") {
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
    form: { persona, csrfToken: csrf.csrfToken, callbackUrl: origin },
    maxRedirects: 0,
  });
  expect(response.status()).toBeLessThan(500);
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("url" in result) ||
    typeof result.url !== "string"
  )
    throw new Error("Fixture sign-in did not return a destination.");
  const destination = new URL(result.url, origin);
  expect(destination.origin).toBe(origin);
  expect(destination.searchParams.get("error")).toBeNull();
}

async function preferences(
  locale: Locale,
  theme: Theme,
  persona: Persona = "ali",
) {
  await database.user.update({
    where: { id: SEED_IDS.users[persona] },
    data: { locale, theme, onboardedAt: instant },
  });
}

/** Only the clock is normalized; real authenticated candidates/counts remain intact. */
async function normalizeContext(route: Route) {
  try {
    const upstream = await route.fetch();
    if (upstream.status() !== 200) {
      await route.fulfill({ response: upstream });
      return;
    }
    const value = captureContextDtoSchema.parse(await upstream.json());
    await route.fulfill({
      response: upstream,
      json: {
        ...value,
        now: instant.toISOString(),
        today: "2026-10-28",
        undoWindowSeconds: 5,
      },
    });
  } catch {
    // Playwright transport errors may embed request cookies; never rethrow them.
    throw new Error("The capture-context clock fixture request failed.");
  }
}

async function session(
  page: Page,
  request: APIRequestContext,
  locale: Locale,
  options: {
    theme?: Theme;
    width?: number;
    persona?: Persona;
    timers?: boolean;
  } = {},
) {
  await preferences(locale, options.theme ?? "LIGHT", options.persona);
  await signIn(request, options.persona);
  await page.setViewportSize({ width: options.width ?? 1440, height: 1000 });
  if (options.timers) await page.clock.install({ time: instant });
  else await page.clock.setFixedTime(instant);
  await page.route("**/api/capture/context", normalizeContext);
}

async function createProject(
  request: APIRequestContext,
  label: string,
  name?: string,
) {
  const response = await request.post("/api/projects", {
    headers: headers(),
    data: { name: name ?? title(label) },
  });
  expect(response.status()).toBe(201);
  const project = projectDtoSchema.parse(await response.json());
  expect(project.name.startsWith(prefix)).toBe(true);
  projectIds.add(project.id);
  return project;
}

async function captured(page: Page) {
  const response = await page.waitForResponse(
    (value) =>
      new URL(value.url()).pathname === "/api/tasks" &&
      value.request().method() === "POST",
  );
  expect(response.status()).toBe(201);
  const task = taskDtoSchema.parse(await response.json());
  taskIds.add(task.id);
  expect(task.title.startsWith(prefix)).toBe(true);
  return task;
}

async function openCapture(page: Page) {
  const controls = composer(page);
  if (controls.mode === "phone")
    await page.locator("#phone-capture-trigger").click();
  else await controls.input.click();
  await expect(controls.input).toBeFocused();
  return controls;
}

function captureLookup(page: Page) {
  return page.waitForResponse(
    (value) =>
      new URL(value.url()).pathname === "/api/capture/context" &&
      value.request().method() === "GET" &&
      value.ok(),
  );
}

async function openNewProjectForm(page: Page, locale: Locale) {
  const { Projects, Shell } = messages(locale);
  if (surface(page) === "phone")
    await page.getByRole("button", { name: Shell.more, exact: true }).click();
  await page.getByRole("link", { name: Shell.projects, exact: true }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page
    .getByRole("button", { name: Projects.newProject, exact: true })
    .click();
  return page.getByRole("dialog", { name: Projects.createTitle, exact: true });
}

function isProjectCreated(value: Response) {
  return (
    new URL(value.url()).pathname === "/api/projects" &&
    value.request().method() === "POST" &&
    value.status() === 201
  );
}

async function createProjectInForm(page: Page, form: Locator, name: string) {
  await form.locator("#project-name").fill(name);
  const [created] = await Promise.all([
    page.waitForResponse(isProjectCreated),
    form.locator("#project-form-save").click(),
  ]);
  const project = projectDtoSchema.parse(await created.json());
  projectIds.add(project.id);
  return project;
}

async function saveTaskFromNewProject(
  page: Page,
  locale: Locale,
  project: ProjectDto,
  taskTitle: string,
) {
  await expect(page).toHaveURL(`/projects/${project.id}`);
  await expect(
    page.getByRole("heading", { name: project.name, exact: true }),
  ).toBeVisible();
  const capture = await openCapture(page);
  await capture.input.fill(taskTitle);
  await expect(
    page.locator(`#capture-chip-project-${capture.mode}`),
  ).toHaveText(project.name);
  const [task] = await Promise.all([captured(page), capture.add.click()]);
  expect(task).toMatchObject({ title: taskTitle, projectId: project.id });
  if (capture.mode === "phone")
    await page
      .getByRole("button", { name: copy(locale).close, exact: true })
      .click();
  await expect(taskRow(page, task.id)).toBeVisible();
}

async function details(page: Page) {
  const control = page.locator(`#capture-details-${surface(page)}`);
  if (
    !(await control.evaluate(
      (element) => element instanceof HTMLDetailsElement && element.open,
    ))
  )
    await control.locator("summary").click();
}

async function save(page: Page): Promise<TaskDto> {
  const result = captured(page);
  await composer(page).add.click();
  return result;
}

async function undo(page: Page, locale: Locale, taskId: string) {
  const action = page.getByRole("button", {
    name: copy(locale).undo,
    exact: true,
  });
  await expect(action).toBeVisible();
  await expect(action).toBeEnabled();
  const [removed] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/tasks/${taskId}` &&
        response.request().method() === "DELETE",
    ),
    action.click(),
  ]);
  expect(removed.status()).toBe(200);
  await expect
    .poll(() => database.task.count({ where: { id: taskId } }))
    .toBe(0);
}

function unavailable(route: Route, status = 503) {
  return route.fulfill({
    status,
    contentType: "application/json",
    json: {
      error: {
        code: status === 403 ? "FORBIDDEN" : "UNAVAILABLE",
        messageKey: "TaskErrors.unavailable",
      },
    },
  });
}

function gate() {
  let release: () => void = () => undefined;
  let arrived: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  return { held, reached, release, arrived };
}

async function cleanup() {
  let recovered = false;
  const ownedTaskWhere = {
    OR: [
      { id: { in: [...taskIds] } },
      { id: { startsWith: prefix } },
      { creatorId: { in: actorIds }, title: { startsWith: prefix } },
    ],
  };
  try {
    await database.notification.deleteMany({
      where: {
        OR: [
          { task: { is: ownedTaskWhere } },
          { actorId: { startsWith: prefix } },
          { userId: { startsWith: prefix } },
        ],
      },
    });
    const tasks = await database.task.findMany({
      where: ownedTaskWhere,
      select: { id: true, creatorId: true, createdAt: true },
    });
    await database.captureReceipt.deleteMany({
      where: { taskId: { in: [...taskIds, ...tasks.map(({ id }) => id)] } },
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
    for (const project of projects)
      await deleteProject(database, actor, project.id, systemClock);
  } catch {
    recovered = true;
  } finally {
    const remainingTasks = await database.task.deleteMany({
      where: ownedTaskWhere,
    });
    const remainingProjects = await database.project.deleteMany({
      where: { name: { startsWith: prefix } },
    });
    recovered ||= remainingTasks.count > 0 || remainingProjects.count > 0;
    await database.user.deleteMany({ where: { id: { startsWith: prefix } } });
    taskIds.clear();
    projectIds.clear();
    for (const user of originalUsers)
      await database.user.update({
        where: { id: user.id },
        data: {
          locale: user.locale,
          theme: user.theme,
          onboardedAt: user.onboardedAt,
          updatedAt: user.updatedAt,
        },
      });
    expect(await database.task.count()).toBe(originalTasks);
    expect(await database.project.count()).toBe(originalProjects);
  }
  expect(
    recovered,
    "Capture fixtures should clean up through services while retaining Activity.",
  ).toBe(false);
}

test.use({ trace: "off" });
test.describe("J2 capture through isolated fixture sessions", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000); // Cold compilation is setup, not the interactive journey.
    await mkdir(reviewDirectory, { recursive: true });
    await seedDatabase(database);
    originalUsers = await database.user.findMany({
      where: { id: { in: actorIds } },
    });
    originalTasks = await database.task.count();
    originalProjects = await database.project.count();
    const context = await browser.newContext({ baseURL: origin });
    try {
      await preferences("en", "LIGHT");
      await signIn(context.request);
      const project = await createProject(context.request, "warm-project");
      await context.request.get("/api/capture/context");
      const warm = await context.request.post("/api/tasks", {
        headers: headers(),
        data: { title: title("warm-task"), projectId: project.id },
      });
      expect(warm.status()).toBe(201);
      const task = taskDtoSchema.parse(await warm.json());
      taskIds.add(task.id);
      expect(
        (
          await context.request.delete(`/api/tasks/${task.id}`, {
            headers: headers(),
          })
        ).status(),
      ).toBe(200);
      const page = await context.newPage();
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`/projects/${project.id}`);
      await expect(page.locator("#capture-input-desktop")).toBeVisible();
      await page.locator("#capture-input-desktop").fill("Warm composer only");
      await details(page);
      await expect(page.locator("#capture-checklist-desktop")).toBeVisible();
      await page.setViewportSize({ width: 375, height: 1000 });
      await page.locator("#phone-capture-trigger").click();
      await expect(page.locator("#capture-input-phone")).toBeVisible();
    } finally {
      await context.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
      await cleanup();
    }
  });
  test.afterEach(async ({ context, page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await context.setOffline(false);
    await cleanup();
  });
  test.afterAll(() => database.$disconnect());

  for (const screen of [
    { locale: "en", theme: "LIGHT", width: 1440 },
    { locale: "ar", theme: "DARK", width: 375 },
  ] as const) {
    test(`${screen.locale}: capture in a newly created project without reloading`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, screen.locale, screen);
      await Promise.all([captureLookup(page), page.goto("/")]);
      let documentRequests = 0;
      page.on("request", (request) => {
        if (
          request.isNavigationRequest() &&
          request.resourceType() === "document"
        )
          documentRequests++;
      });
      const project = await createProjectInForm(
        page,
        await openNewProjectForm(page, screen.locale),
        title(
          screen.locale === "ar" ? "مشروع مراجعة الموقع" : "Website review",
        ),
      );
      await saveTaskFromNewProject(
        page,
        screen.locale,
        project,
        title(
          screen.locale === "ar"
            ? "راجع الصفحة الرئيسية"
            : "Review the home page",
        ),
      );
      expect(documentRequests).toBe(0);
    });
  }

  test("an initial Capture response cannot hide a newly created project", async ({
    context,
    page,
  }) => {
    await session(page, context.request, "en");
    const oldResponse = await context.request.get("/api/capture/context");
    expect(oldResponse.ok()).toBe(true);
    const oldContext = captureContextDtoSchema.parse(await oldResponse.json());
    const initial = gate();
    let projectCreated = false;
    const pending: { route: Route; delivery: Promise<void> }[] = [];
    const observeCreate = (response: Response) => {
      if (isProjectCreated(response)) projectCreated = true;
    };
    const holdInitialLookup = (route: Route) => {
      if (projectCreated) return route.fallback();
      // Development can start multiple requests while the shell hydrates.
      // Every pre-create request must carry the old result if it completes.
      const delivery = initial.held.then(async () => {
        if (route.request().failure()) return;
        try {
          await route.fulfill({ response: oldResponse });
        } catch {
          if (!route.request().failure())
            throw new Error(
              "The pre-create Capture response could not settle.",
            );
        }
      });
      pending.push({ route, delivery });
      return delivery;
    };
    page.on("response", observeCreate);
    await page.route("**/api/capture/context", holdInitialLookup);
    try {
      await page.goto("/");
      const form = await openNewProjectForm(page, "en");
      await expect
        .poll(() => pending.some(({ route }) => !route.request().failure()))
        .toBe(true);

      const [freshResponse, project] = await Promise.all([
        captureLookup(page),
        createProjectInForm(page, form, title("Capture during project setup")),
      ]);
      const freshContext = captureContextDtoSchema.parse(
        await freshResponse.json(),
      );
      expect(oldContext.projects.some(({ id }) => id === project.id)).toBe(
        false,
      );
      expect(freshContext.projects.some(({ id }) => id === project.id)).toBe(
        true,
      );

      initial.release();
      await Promise.all(pending.map(({ delivery }) => delivery));
      await saveTaskFromNewProject(
        page,
        "en",
        project,
        title("Review the project setup"),
      );
    } finally {
      initial.release();
      page.off("response", observeCreate);
      await page.unroute("**/api/capture/context", holdInitialLookup);
    }
  });

  test.describe("phone capture before hydration", () => {
    test.use({ hasTouch: true });

    for (const locale of ["en", "ar"] as const) {
      for (const cancel of [false, true]) {
        test(`${locale}: startup ${cancel ? "clears a canceled keyboard activation" : "opens on the first tap"}`, async ({
          context,
          page,
        }) => {
          const scripts = Promise.withResolvers<void>();
          const hydrationErrors: string[] = [];
          const recordHydrationError = (message: string) => {
            if (/hydration failed/iu.test(message))
              hydrationErrors.push(message.split("\n")[0]);
          };
          page.on("pageerror", ({ message }) => recordHydrationError(message));
          page.on("console", (message) => {
            if (message.type() === "error")
              recordHydrationError(message.text());
          });
          await session(page, context.request, locale, {
            width: 375,
            theme: locale === "ar" ? "DARK" : "LIGHT",
          });
          await page.route(
            (url) =>
              url.pathname.startsWith("/_next/static/") &&
              url.pathname.endsWith(".js"),
            async (route) => {
              await scripts.promise;
              await route.continue();
            },
          );

          const trigger = page.locator("#phone-capture-trigger");
          const input = page.locator("#capture-input-phone");
          try {
            await page.goto("/", { waitUntil: "commit" });
            if (cancel) await trigger.press("Enter");
            else await trigger.tap();
            await expect(trigger).toHaveAttribute("aria-busy", "true");
            await expect(input).toHaveCount(0);
            if (cancel) {
              await page.keyboard.press("Escape");
              await expect(trigger).not.toHaveAttribute("aria-busy", "true");
            }
          } finally {
            scripts.resolve();
          }

          await page.waitForFunction(() => !window.mahammTakePhoneCapture);
          await expect(trigger).not.toHaveAttribute("aria-busy", "true");
          if (cancel) {
            await expect(trigger).toHaveAttribute("aria-expanded", "false");
            await trigger.tap();
          }
          await expect(input).toBeFocused();
          const draft = title("first-tap");
          await page.keyboard.type(draft);
          await expect(input).toHaveValue(draft);
          await page.keyboard.press("Escape");
          await expect(trigger).toBeFocused();
          await trigger.tap();
          await expect(input).toBeFocused();
          await expect(input).toHaveValue(draft);
          expect(hydrationErrors).toEqual([]);
        });
      }
    }
  });

  for (const locale of ["en", "ar"] as const) {
    for (const theme of ["LIGHT", "DARK"] as const) {
      for (const width of [375, 1440]) {
        test(`${locale}/${theme}/${width}: two-action project capture is accessible and Undo removes accepted work`, async ({
          context,
          page,
        }) => {
          await session(page, context.request, locale, { theme, width });
          const project = await createProject(
            context.request,
            "project",
            title(
              locale === "ar"
                ? "مشروع بتفاصيل طويلة للفريق"
                : "A long project name for the team",
            ),
          );
          await page.goto(`/projects/${project.id}`);
          await expect(page.getByRole("heading", { level: 1 })).toHaveText(
            project.name,
          );
          let interactions = 0;
          const controls = await openCapture(page);
          interactions++;
          const savedTitle = title(
            locale === "ar" ? "😀 إعداد الملخّص" : "😀 Prepare the summary",
          );
          const dateWord = locale === "ar" ? "بكرة" : "tomorrow";
          await controls.input.fill(
            `${savedTitle} #${project.name} ${dateWord} !`,
          );
          await expect(controls.add).toBeEnabled();
          await expect(
            page.locator(`#capture-chip-project-${controls.mode}`),
          ).toContainText(project.name);
          await expect(
            page.locator(`#capture-chip-date-${controls.mode}`),
          ).toContainText("29");
          await expect(
            page.locator(`#capture-chip-priority-${controls.mode}`),
          ).toBeVisible();
          await expect(controls.input).toHaveAttribute("dir", "auto");
          await expect(page.locator("html")).toHaveAttribute("lang", locale);
          await expect(page.locator("html")).toHaveAttribute(
            "dir",
            locale === "ar" ? "rtl" : "ltr",
          );
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            theme.toLowerCase(),
          );
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
            [],
          );
          await page.screenshot({
            path: resolve(
              reviewDirectory,
              `capture-${locale}-${theme.toLowerCase()}-${width}.png`,
            ),
            fullPage: true,
            animations: "disabled",
          });
          const bounds = await controls.add.boundingBox();
          expect(bounds?.height).toBeGreaterThanOrEqual(44);
          expect(bounds?.width).toBeGreaterThanOrEqual(44);
          const added = captured(page);
          await controls.input.press("Enter");
          interactions++;
          const task = await added;
          expect(interactions).toBeLessThanOrEqual(3);
          expect(task.title).toBe(savedTitle);
          expect(task.ownerId).toBe(SEED_IDS.users.ali);
          expect(task.acceptance).toBe("ACCEPTED");
          expect(task.projectId).toBe(project.id);
          expect(task.dueDate).toBe("2026-10-29");
          expect(task.priority).toBe("HIGH");
          await expect(controls.input).toHaveValue("");
          await expect(controls.input).toBeFocused();
          await expect(taskRow(page, task.id)).toContainText(savedTitle);
          await undo(page, locale, task.id);
          await expect(taskRow(page, task.id)).toHaveCount(0);
          await expect(controls.input).toBeFocused();
          const activity = await database.activity.findMany({
            where: { taskId: task.id },
            select: { type: true },
          });
          expect(activity.map(({ type }) => type).sort()).toEqual([
            "CREATED",
            "DELETED",
          ]);
        });
      }
    }

    test(`${locale}: keyboard, IME, explicit duplicate choices and literal corrections preserve intent`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, locale);
      const name = title("duplicate-project");
      await createProject(context.request, "duplicate-one", name);
      const selectedProject = await createProject(
        context.request,
        "duplicate-two",
        name,
      );
      await database.user.create({
        data: {
          id: `${prefix}-duplicate-user`,
          microsoftOid: randomUUID(),
          email: `${prefix}-duplicate@example.invalid`,
          nameEn: "Sara",
          nameAr: "سارة",
        },
      });
      await page.goto("/");
      const controls = await openCapture(page);
      const written = title("keyboard");
      let posts = 0;
      page.on("request", (request) => {
        if (
          new URL(request.url()).pathname === "/api/tasks" &&
          request.method() === "POST"
        )
          posts++;
      });
      await controls.input.fill(`${written} @Unknown`);
      await expect(controls.add).toBeEnabled();
      await controls.input.dispatchEvent("compositionstart", { data: "س" });
      await controls.input.dispatchEvent("keydown", {
        key: "Enter",
        code: "Enter",
        isComposing: true,
        bubbles: true,
      });
      await controls.input.dispatchEvent("compositionend", { data: "س" });
      expect(posts).toBe(0);
      await controls.input.press("Enter");
      await expect(page.locator("#capture-problem-desktop")).toContainText(
        copy(locale).unresolved,
      );
      expect(posts).toBe(0);
      await page
        .locator("#capture-resolve-person-desktop")
        .selectOption(SEED_IDS.users.hassan);
      await expect(page.locator("#capture-chip-person-desktop")).toContainText(
        locale === "ar" ? "حسن" : "Hassan",
      );
      await controls.input.fill(`${written} @Has`);
      await expect(page.locator("#capture-suggestions-desktop")).toBeVisible();
      await controls.input.press("ArrowDown");
      await expect(controls.input).toHaveAttribute(
        "aria-activedescendant",
        /capture-option-desktop-person-/,
      );
      await controls.input.press("Enter");
      await expect(page.locator("#capture-chip-person-desktop")).toContainText(
        locale === "ar" ? "حسن" : "Hassan",
      );
      await expect(controls.input).toBeFocused();
      expect(posts).toBe(0);
      await controls.input.fill(`${written} @Sa`);
      await expect(
        page.locator("#capture-suggestions-desktop").getByRole("option"),
      ).toHaveCount(2);
      await page
        .locator(`#capture-option-desktop-person-${SEED_IDS.users.sara}`)
        .click();
      await controls.input.press("End");
      await page.keyboard.insertText(` #${name}`);
      await expect(
        page.locator("#capture-suggestions-desktop").getByRole("option"),
      ).toHaveCount(2);
      await page
        .locator(`#capture-option-desktop-project-${selectedProject.id}`)
        .click();
      const literalDate = locale === "ar" ? "الجمعة بكرة" : "Friday tomorrow";
      await controls.input.press("End");
      await page.keyboard.insertText(` ${literalDate} !`);
      const priorityLabel = copy(locale).treatAsTitle.replace("{text}", "!");
      const priority = page
        .locator("#capture-chip-priority-desktop")
        .getByRole("button", { name: priorityLabel });
      const tooltip = page.getByRole("tooltip");
      await priority.hover();
      await expect(tooltip).toHaveText(priorityLabel);
      await page.mouse.move(12, 12, { steps: 8 });
      await expect(tooltip).toHaveCount(0);
      await priority.focus();
      await expect(tooltip).toHaveText(priorityLabel);
      await priority.press("Escape");
      await expect(tooltip).toHaveCount(0);
      await page
        .locator("#capture-chip-date-desktop")
        .getByRole("button", {
          name: copy(locale).treatAsTitle.replace(
            "{text}",
            locale === "ar" ? "بكرة" : "tomorrow",
          ),
        })
        .click();
      const task = await save(page);
      expect(task.ownerId).toBe(SEED_IDS.users.sara);
      expect(task.projectId).toBe(selectedProject.id);
      expect(task.acceptance).toBe("PENDING");
      expect(task.dueDate).toBeNull();
      expect(task.priority).toBe("HIGH");
      expect(task.title).toBe(`${written} ${literalDate}`);
      expect(posts).toBe(1);
    });

    test.describe(`${locale}: choose a Capture due date`, () => {
      test.use({ hasTouch: true });

      test("Escape keeps Capture open during calendar loading and native fallback", async ({
        context,
        page,
      }) => {
        await session(page, context.request, locale, { width: 375 });
        await page.goto("/");
        const controls = await openCapture(page);
        const date = messages(locale).Ui.date;
        const trigger = controls.form.getByRole("button", {
          name: new RegExp(`^${date.label}`),
        });
        await expect(trigger).toBeEnabled();
        const releaseScripts = Promise.withResolvers<void>();
        let heldRequests = 0;
        const scriptAsset = /\/_next\/static\/chunks\/.+\.js(?:\?|$)/u;
        await page.route(scriptAsset, async (route) => {
          heldRequests++;
          await releaseScripts.promise;
          await route.abort();
        });

        try {
          await trigger.press("Enter");
          await expect.poll(() => heldRequests).toBeGreaterThan(0);
          const loading = controls.form.getByText(date.calendarLoading, {
            exact: true,
          });
          await expect(loading).toHaveCount(1);
          await page.keyboard.press("Escape");
          await expect(loading).toHaveCount(0);
          await expect(controls.form).toBeVisible();
          releaseScripts.resolve();

          await trigger.press("Enter");
          const native = controls.form.locator('input[type="date"]');
          await expect(native).toBeFocused();
          await controls.input.fill(title("fallback-date"));
          await expect(controls.input).toBeFocused();
          await native.focus();
          await page.keyboard.press("Escape");
          await expect(native).toHaveCount(0);
          await expect(controls.form).toBeVisible();
          await expect(trigger).toBeFocused();
        } finally {
          releaseScripts.resolve();
          await page.unroute(scriptAsset);
        }
      });

      for (const width of [375, 1440]) {
        test(`${width}: picks and saves a future date before typing a task`, async ({
          context,
          page,
        }) => {
          await session(page, context.request, locale, { width });
          await page.goto("/");
          const controls = await openCapture(page);
          const labels = messages(locale).Ui.date;
          const dateControl = controls.form.locator(
            `#capture-chip-date-${controls.mode}`,
          );
          const trigger = dateControl.getByRole("button", {
            name: new RegExp(`^${labels.label}`),
          });
          const popup = page.getByRole("dialog", {
            name: labels.label,
            exact: true,
          });
          const activate = (button: Locator) =>
            width === 375 ? button.tap() : button.press("Enter");
          const chooseLaterDate = async () => {
            await activate(trigger);
            await activate(
              popup.getByRole("button", {
                name: labels.nextMonth,
                exact: true,
              }),
            );
            await activate(popup.locator('[data-day="2026-11-15"] button'));
            await expect(popup).toBeHidden();
            await expect(trigger).toBeFocused();
            await expect(trigger).toContainText("15");
          };

          await expect(controls.input).toHaveValue("");
          await expect(trigger).toBeEnabled();
          await activate(trigger);
          await expect(popup.getByRole("grid")).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(popup).toBeHidden();
          await expect(controls.form).toBeVisible();
          await expect(trigger).toBeFocused();
          await chooseLaterDate();

          const written = title("picked-date");
          const inferred = locale === "ar" ? "بكرة" : "tomorrow";
          await controls.input.fill(`${written} ${inferred} 4pm`);
          await expect(trigger).toContainText("15");
          await activate(
            dateControl.getByRole("button", {
              name: copy(locale).clearDueDate,
              exact: true,
            }),
          );
          await expect(trigger).toContainText("29");
          await chooseLaterDate();

          const task = await save(page);
          expect(task).toMatchObject({
            title: written,
            dueDate: "2026-11-15",
            dueTime: "16:00",
          });
          const stored = await database.task.findUniqueOrThrow({
            where: { id: task.id },
            select: { dueDate: true, dueTime: true },
          });
          expect(stored.dueDate?.toISOString().slice(0, 10)).toBe("2026-11-15");
          expect(stored.dueTime).toBe("16:00");
        });
      }
    });

    test(`${locale}: ordinary assignment stays pending and its five-second Undo expires without deleting`, async ({
      context,
      page,
    }) => {
      const persona: Persona = locale === "ar" ? "mohamed" : "ali";
      await session(page, context.request, locale, { persona, timers: true });
      await page.goto("/");
      const controls = await openCapture(page);
      const written = title("ordinary-request");
      await controls.input.fill(`${written} @Sara`);
      await expect(controls.add).toBeEnabled();
      const pending = captured(page);
      await controls.input.press("Enter");
      const task = await pending;
      expect(task.creatorId).toBe(SEED_IDS.users[persona]);
      expect(task.ownerId).toBe(SEED_IDS.users.sara);
      expect(task.requesterId).toBe(SEED_IDS.users[persona]);
      expect(task.acceptance).toBe("PENDING");
      expect(task.dueDate).toBeNull();
      await expect(
        page.getByText(copy(locale).requested, { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: copy(locale).undo, exact: true }),
      ).toBeVisible();
      await controls.input.focus();
      await page.mouse.move(0, 0);
      await page.clock.runFor(5_100);
      await expect(
        page.getByRole("button", { name: copy(locale).undo, exact: true }),
      ).toHaveCount(0);
      expect(await database.task.count({ where: { id: task.id } })).toBe(1);
    });

    test(`${locale}: progressive private details persist ordered checklist and requester without granting access`, async ({
      context,
      page,
      playwright,
    }) => {
      await session(page, context.request, locale, { width: 375 });
      await page.goto("/");
      const controls = await openCapture(page);
      const written = title("personal");
      const description =
        locale === "ar"
          ? "تفاصيل **خاصة**\nللمراجعة."
          : "Personal **context**\nfor review.";
      const steps =
        locale === "ar"
          ? ["مراجعة المسودة", "إرسال النسخة", "تأكيد التسليم"]
          : ["Review draft", "Send copy", "Confirm delivery"];
      const discardedStep = locale === "ar" ? "خطوة زائدة" : "Extra step";
      await controls.input.fill(written);
      await details(page);
      await page.locator("#capture-requester-phone").selectOption({
        label: locale === "ar" ? "حسن" : "Hassan",
      });
      await page.locator("#capture-description-phone").fill(description);

      const checklistInput = page.locator("#capture-checklist-phone");
      const checklistRows = page
        .locator("#capture-checklist-items-phone")
        .getByRole("listitem");
      const addStep = page.getByRole("button", {
        name: copy(locale).checklistAdd,
        exact: true,
      });
      await expect(page.getByText(copy(locale).checklistEmpty)).toBeVisible();
      await expect(addStep).toBeDisabled();
      await checklistInput.fill(` ${steps[0]} `);
      await checklistInput.press("Enter");
      await expect(checklistRows).toHaveText([steps[0]]);
      await expect(checklistInput).toBeFocused();
      await expect(controls.input).toHaveValue(written);
      expect(await database.task.count({ where: { title: written } })).toBe(0);

      await checklistInput.fill(discardedStep);
      await addStep.click();
      await checklistInput.fill(steps[1]);
      await addStep.click();
      await expect(checklistRows).toHaveText([
        steps[0],
        discardedStep,
        steps[1],
      ]);
      await page
        .getByRole("button", {
          name: copy(locale).checklistRemove.replace("{step}", discardedStep),
          exact: true,
        })
        .click();
      await expect(checklistRows).toHaveText(steps.slice(0, 2));
      await expect(checklistInput).toBeFocused();

      await checklistInput.fill(steps[2]);
      await page.locator("#capture-details-phone summary").click();
      await expect(checklistInput).toBeHidden();
      await details(page);
      await expect(checklistRows).toHaveText(steps.slice(0, 2));
      await expect(checklistInput).toHaveValue(steps[2]);
      await page.locator("#capture-private-phone").click();
      const task = await save(page);
      expect(task.isPrivate).toBe(true);
      expect(task.ownerId).toBe(SEED_IDS.users.ali);
      expect(task.creatorId).toBe(SEED_IDS.users.ali);
      expect(task.requesterId).toBe(SEED_IDS.users.hassan);
      expect(task.acceptance).toBe("ACCEPTED");
      expect(fingerprint(task.description)).toBe(fingerprint(description));
      const checklist = await database.checklistItem.findMany({
        where: { taskId: task.id },
        orderBy: { sortKey: "asc" },
        select: { text: true, done: true },
      });
      expect(checklist).toEqual(steps.map((text) => ({ text, done: false })));
      const outsider = await playwright.request.newContext({ baseURL: origin });
      try {
        await signIn(outsider, "mohamed");
        expect((await outsider.get(`/api/tasks/${task.id}`)).status()).toBe(
          404,
        );
      } finally {
        await outsider.dispose();
      }
      await expect(controls.input).toHaveValue("");
      await expect(page.locator("#capture-checklist-phone")).toHaveValue("");
      await expect(checklistRows).toHaveCount(0);
      await expect(page.locator("#capture-private-phone")).not.toBeChecked();
      await undo(page, locale, task.id);
      expect(
        await database.checklistItem.count({ where: { taskId: task.id } }),
      ).toBe(0);
    });

    test(`${locale}: failed optimistic save rolls back work and offline keeps the editable draft`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, locale);
      const project = await createProject(context.request, "save-recovery");
      await page.goto(`/projects/${project.id}`);
      const controls = await openCapture(page);
      const written = title("save-recovery");
      await controls.input.fill(written);
      const held = gate();
      const reject = async (route: Route) => {
        held.arrived();
        await held.held;
        await unavailable(route);
      };
      await page.route("**/api/tasks", reject);
      try {
        await controls.add.click();
        await held.reached;
        await expect(
          page.locator("#project-tasks").getByText(written, { exact: true }),
        ).toBeVisible();
      } finally {
        held.release();
      }
      await expect(page.locator("#capture-failed-save-desktop")).toContainText(
        copy(locale).saveFailed,
      );
      await expect(
        page.locator("#project-tasks").getByText(written, { exact: true }),
      ).toHaveCount(0);
      await expect(controls.input).toHaveValue(written);
      await context.setOffline(true);
      await expect(
        controls.form.getByText(copy(locale).offline, { exact: true }),
      ).toBeVisible();
      await expect(controls.add).toBeEnabled();
      await controls.input.fill(`${written}-retained`);
      await expect(controls.input).toHaveValue(`${written}-retained`);
      await context.setOffline(false);
      await page.unroute("**/api/tasks", reject);
      await expect(controls.add).toBeEnabled();
      const task = await save(page);
      expect(task.title).toBe(`${written}-retained`);
      await expect(taskRow(page, task.id)).toBeVisible();
    });

    test(`${locale}: an offline capture survives navigation and replays once after a lost response`, async ({
      context,
      page,
    }) => {
      await page.addInitScript(() => {
        // Force the foreground path so this test can lose the acknowledgment.
        if (typeof ServiceWorkerRegistration !== "undefined")
          Object.defineProperty(ServiceWorkerRegistration.prototype, "sync", {
            configurable: true,
            get: () => undefined,
          });
      });
      await session(page, context.request, locale, {
        theme: locale === "ar" ? "DARK" : "LIGHT",
        width: locale === "ar" ? 375 : 1440,
      });
      await Promise.all([captureLookup(page), page.goto("/my-tasks")]);
      await expect
        .poll(async () => {
          const worker = context
            .serviceWorkers()
            .find(
              (candidate) => new URL(candidate.url()).pathname === "/sw.js",
            );
          return worker
            ? worker.evaluate(() => "MahammCaptureQueue" in globalThis)
            : false;
        })
        .toBe(true);
      const controls = await openCapture(page);
      const written = title("persisted-offline");
      await controls.input.fill(
        `${written} ${locale === "ar" ? "غدا" : "tomorrow"}`,
      );
      const dateLabels = messages(locale).Ui.date;
      await controls.form
        .getByRole("button", { name: new RegExp(`^${dateLabels.label}`) })
        .click();
      await page
        .getByRole("dialog", { name: dateLabels.label, exact: true })
        .getByRole("button", { name: dateLabels.nextWeek, exact: true })
        .click();
      await context.setOffline(true);
      await expect(controls.add).toBeEnabled();
      await details(page);
      await page
        .locator(`#capture-requester-${surface(page)}`)
        .selectOption(SEED_IDS.users.hassan);
      await controls.add.press("Enter");
      await expect(controls.input).toHaveValue("");
      await expect(
        page.getByText(copy(locale).offlineSaved, { exact: true }),
      ).toBeVisible();
      expect(await database.task.count({ where: { title: written } })).toBe(0);

      await page.goto("about:blank");
      const attempts: {
        id?: string;
        time?: string;
        actor?: string;
        status?: number;
      }[] = [];
      await page.route("**/api/tasks", async (route) => {
        if (route.request().method() !== "POST") {
          await route.continue();
          return;
        }
        const headers = route.request().headers();
        const attempt = {
          id: headers[captureReplayHeaders.id],
          time: headers[captureReplayHeaders.capturedAt],
          actor: headers[captureReplayHeaders.actor],
        };
        const upstream = await route.fetch();
        attempts.push({ ...attempt, status: upstream.status() });
        if (upstream.status() === 201) {
          const task = taskDtoSchema.parse(await upstream.json());
          taskIds.add(task.id);
        }
        if (attempts.length === 1) await route.abort("failed");
        else await route.fulfill({ response: upstream });
      });
      await context.setOffline(false);
      await page.goto("/my-tasks");
      await expect.poll(() => attempts.length).toBe(1);
      const sync = page.getByRole("button", {
        name: copy(locale).offlineSyncNow,
      });
      await expect(sync).toBeVisible();
      await sync.click();
      await expect(sync).toHaveCount(0);
      await expect.poll(() => attempts.length).toBe(2);
      expect(attempts[1]).toEqual(attempts[0]);
      expect(attempts[0]).toMatchObject({
        status: 201,
        actor: SEED_IDS.users.ali,
        time: expect.stringMatching(/^2026-10-28T07:/u),
      });
      const tasks = await database.task.findMany({
        where: { title: written },
        select: { id: true, dueDate: true, requesterId: true },
      });
      expect(tasks).toHaveLength(1);
      expect(tasks[0].dueDate?.toISOString().slice(0, 10)).toBe("2026-11-01");
      expect(tasks[0].requesterId).toBe(SEED_IDS.users.hassan);
      const receipts = await database.captureReceipt.findMany({
        where: { taskId: tasks[0].id },
        select: { capturedAt: true },
      });
      expect(
        receipts.map(({ capturedAt }) => capturedAt.toISOString()),
      ).toEqual([attempts[0].time]);
      await expect(taskRow(page, tasks[0].id)).toBeVisible();
      await page.reload();
      await expect(taskRow(page, tasks[0].id)).toBeVisible();
      await expect(sync).toHaveCount(0);
      expect(attempts).toHaveLength(2);
    });

    test(`${locale}: a queued task with an archived project opens for correction`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, locale);
      const project = await createProject(
        context.request,
        "queued-review-project",
      );
      await Promise.all([
        captureLookup(page),
        page.goto(`/projects/${project.id}`),
      ]);
      let controls = await openCapture(page);
      const written = title("queued-review-task");
      const input = `${written} ${locale === "ar" ? "غدا" : "tomorrow"}`;
      const queuedStep = locale === "ar" ? "أرسل النسخة" : "Send the copy";
      const currentStep = locale === "ar" ? "راجع التواريخ" : "Check the dates";
      const checklistInput = page.locator(
        `#capture-checklist-${surface(page)}`,
      );
      await controls.input.fill(input);
      await expect(
        controls.chips.getByText(project.name, { exact: true }),
      ).toBeVisible();
      await details(page);
      await checklistInput.fill(queuedStep);
      await context.setOffline(true);
      await controls.add.press("Enter");
      await expect(controls.input).toHaveValue("");
      await database.project.update({
        where: { id: project.id },
        data: { status: "ARCHIVED" },
      });
      await page.goto("about:blank");
      await page.unroute("**/api/capture/context", normalizeContext);
      await context.setOffline(false);
      await page.goto("/my-tasks");
      controls = await openCapture(page);
      const review = controls.form.getByRole("button", {
        name: copy(locale).offlineReviewAction,
      });
      await expect(review).toBeEnabled();
      expect(await database.task.count({ where: { title: written } })).toBe(0);
      await details(page);
      await checklistInput.fill(currentStep);
      await expect(review).toBeDisabled();
      await expect(controls.input).toHaveValue("");
      await checklistInput.press("Enter");
      await expect(checklistInput).toHaveValue("");
      await expect(review).toBeDisabled();
      await controls.form
        .getByRole("button", {
          name: copy(locale).checklistRemove.replace("{step}", currentStep),
        })
        .click();
      await expect(review).toBeEnabled();
      await review.press("Enter");
      await expect(
        controls.form.getByText(copy(locale).offlineEditing, { exact: true }),
      ).toBeVisible();
      await expect(controls.input).toHaveValue(input);
      await expect(checklistInput).toHaveValue(queuedStep);
      await controls.form
        .getByRole("button", { name: copy(locale).offlineNoProject })
        .press("Enter");
      await controls.add.press("Enter");
      await expect
        .poll(() => database.task.count({ where: { title: written } }))
        .toBe(1);
      const task = await database.task.findFirstOrThrow({
        where: { title: written },
        select: { id: true, title: true, projectId: true, dueDate: true },
      });
      taskIds.add(task.id);
      expect(task).toMatchObject({ title: written, projectId: null });
      expect(task.dueDate?.toISOString().slice(0, 10)).toBe("2026-10-29");
      expect(
        await database.checklistItem.findMany({
          where: { taskId: task.id },
          select: { text: true, done: true },
        }),
      ).toEqual([{ text: queuedStep, done: false }]);
      const receipt = await database.captureReceipt.findFirstOrThrow({
        where: { taskId: task.id },
        select: { capturedAt: true },
      });
      expect(receipt.capturedAt.toISOString()).toMatch(/^2026-10-28T07:/u);
      await expect(taskRow(page, task.id)).toBeVisible();
      await expect(review).toHaveCount(0);
    });

    test(`${locale}: pressing Add after an ambiguous online save reuses the same receipt`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, locale);
      await Promise.all([captureLookup(page), page.goto("/my-tasks")]);
      const controls = await openCapture(page);
      const written = title("retry-add-online");
      const ids: string[] = [];
      await page.route("**/api/tasks", async (route) => {
        const id = route.request().headers()[captureReplayHeaders.id];
        const upstream = await route.fetch();
        ids.push(id);
        if (upstream.status() === 201)
          taskIds.add(taskDtoSchema.parse(await upstream.json()).id);
        if (ids.length === 1) await route.abort("failed");
        else await route.fulfill({ response: upstream });
      });
      await controls.input.fill(written);
      await controls.add.press("Enter");
      await expect(page.locator("#capture-failed-save-desktop")).toContainText(
        copy(locale).saveFailed,
      );
      await expect(controls.input).toHaveValue(written);
      const task = await save(page);
      expect(task.title).toBe(written);
      expect(ids).toEqual([expect.any(String), ids[0]]);
      expect(await database.task.count({ where: { title: written } })).toBe(1);
      await expect(controls.input).toHaveValue("");
      await expect(taskRow(page, task.id)).toBeVisible();
    });

    test(`${locale}: pending edits survive a failed attempt and Retry resends its immutable snapshot once`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, locale);
      const project = await createProject(context.request, "pending-edits");
      await page.goto(`/projects/${project.id}`);
      const controls = await openCapture(page);
      const first = title("attempt-A");
      const next = title("draft-B");
      await controls.input.fill(first);
      await details(page);
      await page
        .locator("#capture-description-desktop")
        .fill("Attempt A context");
      await expect(controls.add).toBeEnabled();
      const bodies: unknown[] = [];
      page.on("request", (request) => {
        if (
          new URL(request.url()).pathname === "/api/tasks" &&
          request.method() === "POST"
        )
          bodies.push(request.postDataJSON());
      });
      const held = gate();
      const reject = async (route: Route) => {
        held.arrived();
        await held.held;
        await unavailable(route);
      };
      await page.route("**/api/tasks", reject);
      try {
        await controls.input.press("Enter");
        await held.reached;
        await controls.input.press("Enter");
        expect(bodies).toHaveLength(1);
        await controls.input.fill(next);
        await page
          .locator("#capture-description-desktop")
          .fill("Draft B context");
      } finally {
        held.release();
      }
      const feedback = page
        .locator('[data-tone="error"]')
        .filter({ hasText: copy(locale).saveFailed });
      await expect(feedback).toBeVisible();
      await expect(controls.input).toHaveValue(next);
      await expect(page.locator("#capture-problem-desktop")).not.toBeVisible();
      await page.unroute("**/api/tasks", reject);
      const retried = captured(page);
      await feedback
        .getByRole("button", { name: copy(locale).retry, exact: true })
        .click();
      const task = await retried;
      expect(task.title).toBe(first);
      expect(task.description).toBe("Attempt A context");
      expect(bodies).toHaveLength(2);
      expect(fingerprint(bodies[1])).toBe(fingerprint(bodies[0]));
      await expect(controls.input).toHaveValue(next);
      await expect(page.locator("#capture-description-desktop")).toHaveValue(
        "Draft B context",
      );
      expect(await database.task.count({ where: { title: next } })).toBe(0);
      await expect(taskRow(page, task.id)).toBeVisible();
    });

    test(`${locale}: Undo before acknowledgement deletes the authoritative ID and preserves the next draft`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, locale, { width: 375 });
      const project = await createProject(context.request, "pending-undo");
      await page.goto(`/projects/${project.id}`);
      const controls = await openCapture(page);
      const written = title("pending-undo");
      const next = title("next-draft");
      await controls.input.fill(written);
      const held = gate();
      let created: TaskDto | undefined;
      const hold = async (route: Route) => {
        try {
          const upstream = await route.fetch();
          created = taskDtoSchema.parse(await upstream.json());
          taskIds.add(created.id);
          held.arrived();
          await held.held;
          await route.fulfill({ response: upstream });
        } catch {
          throw new Error(
            "The capture acknowledgement fixture request failed.",
          );
        }
      };
      await page.route("**/api/tasks", hold);
      const deletedIds: string[] = [];
      page.on("request", (request) => {
        if (
          request.method() === "DELETE" &&
          new URL(request.url()).pathname.startsWith("/api/tasks/")
        )
          deletedIds.push(new URL(request.url()).pathname.split("/").at(-1)!);
      });
      try {
        await controls.add.click();
        await held.reached;
        await controls.input.fill(next);
        await page
          .getByRole("button", { name: copy(locale).undo, exact: true })
          .click();
        expect(deletedIds).toEqual([]);
        await expect(
          page.getByText(copy(locale).undoing, { exact: true }),
        ).toBeVisible();
      } finally {
        held.release();
      }
      if (!created) throw new Error("The pending fixture did not commit.");
      await expect
        .poll(() => database.task.count({ where: { id: created!.id } }))
        .toBe(0);
      expect(deletedIds).toEqual([created.id]);
      await expect(controls.input).toHaveValue(next);
      await expect(taskRow(page, created.id)).toHaveCount(0);
    });

    test(`${locale}: acknowledged Undo completes while the follow-up context read remains held`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, locale);
      const project = await createProject(context.request, "undo-held-refresh");
      await page.goto(`/projects/${project.id}`);
      const controls = await openCapture(page);
      await controls.input.fill(title("undo-held-refresh"));
      await expect(controls.add).toBeEnabled();

      const held = gate();
      let acknowledged = false;
      let readHeld = false;
      let readReleased = false;
      let taskId: string | undefined;
      let deleteStatus: number | undefined;
      const observe = (response: Response) => {
        const path = new URL(response.url()).pathname;
        if (
          path === "/api/tasks" &&
          response.request().method() === "POST" &&
          response.status() === 201
        )
          acknowledged = true;
        if (
          taskId &&
          path === `/api/tasks/${taskId}` &&
          response.request().method() === "DELETE"
        )
          deleteStatus = response.status();
      };
      const hold = async (route: Route) => {
        try {
          if (!acknowledged || readHeld || route.request().method() !== "GET") {
            await route.fallback();
            return;
          }
          readHeld = true;
          await held.held;
          // Undo may cancel this obsolete read. Releasing the fixture must not
          // turn that expected cancellation into a transport diagnostic.
          if (route.request().failure()) return;
          await route.abort("aborted");
        } catch {
          if (!route.request().failure())
            throw new Error("The held capture-context fixture failed.");
        }
      };
      page.on("response", observe);
      try {
        await page.route("**/api/capture/context", hold);
        const [task] = await Promise.all([
          captured(page),
          controls.add.click(),
        ]);
        taskId = task.id;
        await expect(
          page.getByText(copy(locale).added, { exact: true }),
        ).toBeVisible();
        await expect.poll(() => readHeld).toBe(true);
        const action = page.getByRole("button", {
          name: copy(locale).undo,
          exact: true,
        });
        await expect(action).toBeVisible();
        await expect(action).toBeEnabled();
        await action.click();
        await expect.poll(() => deleteStatus).toBe(200);
        await expect
          .poll(() => database.task.count({ where: { id: task.id } }))
          .toBe(0);
        expect(readReleased).toBe(false);
        await expect(taskRow(page, task.id)).toHaveCount(0);
      } finally {
        readReleased = true;
        held.release();
        page.off("response", observe);
        await page.unroute("**/api/capture/context", hold);
      }
    });

    test(`${locale}: failed Undo restores saved work and Retry cannot target the next draft`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, locale);
      const project = await createProject(context.request, "undo-recovery");
      await page.goto(`/projects/${project.id}`);
      const controls = await openCapture(page);
      await controls.input.fill(title("undo-recovery"));
      const task = await save(page);
      await expect(taskRow(page, task.id)).toBeVisible();
      const held = gate();
      const reject = async (route: Route) => {
        held.arrived();
        await held.held;
        await unavailable(route);
      };
      await page.route(`**/api/tasks/${task.id}`, reject);
      try {
        await page
          .getByRole("button", { name: copy(locale).undo, exact: true })
          .click();
        await held.reached;
        await expect(taskRow(page, task.id)).toHaveCount(0);
      } finally {
        held.release();
      }
      const feedback = page
        .locator('[data-tone="error"]')
        .filter({ hasText: copy(locale).undoFailed });
      await expect(feedback).toBeVisible();
      await expect(taskRow(page, task.id)).toBeVisible();
      expect(await database.task.count({ where: { id: task.id } })).toBe(1);
      const next = title("unrelated-next-draft");
      await controls.input.fill(next);
      await page.unroute(`**/api/tasks/${task.id}`, reject);
      const deleted = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === `/api/tasks/${task.id}` &&
          response.request().method() === "DELETE",
      );
      await feedback
        .getByRole("button", { name: copy(locale).retry, exact: true })
        .click();
      expect((await deleted).status()).toBe(200);
      await expect(taskRow(page, task.id)).toHaveCount(0);
      await expect(controls.input).toHaveValue(next);
      expect(await database.task.count({ where: { title: next } })).toBe(0);
    });

    test(`${locale}: context loading, denial and retry preserve the draft without exposing stale choices or private content`, async ({
      context,
      page,
    }) => {
      await session(page, context.request, locale);
      const privateTitle = title("synthetic-hidden-content");
      await database.task.create({
        data: {
          id: `${prefix}-hidden-task`,
          title: privateTitle,
          creatorId: SEED_IDS.users.sara,
          ownerId: SEED_IDS.users.sara,
          requesterId: SEED_IDS.users.sara,
          isPrivate: true,
          dueDate: instant,
          createdAt: instant,
          updatedAt: instant,
          lastActivityAt: instant,
        },
      });
      const held = gate();
      const initialError = async (route: Route) => {
        held.arrived();
        await held.held;
        await unavailable(route);
      };
      await page.route("**/api/capture/context", initialError);
      await page.goto("/");
      const controls = await openCapture(page);
      const written = title("context-draft");
      try {
        await held.reached;
        await controls.input.fill(written);
        await expect(controls.add).toBeDisabled();
      } finally {
        held.release();
      }
      await expect(
        page.locator("#capture-context-error-desktop"),
      ).toBeVisible();
      await expect(controls.input).toHaveValue(written);
      await page.unroute("**/api/capture/context", initialError);
      await page.locator("#capture-retry-context-desktop").click();
      await expect(controls.add).toBeEnabled();
      await controls.input.fill(`${written} @Sa`);
      const sara = page.locator(
        `#capture-option-desktop-person-${SEED_IDS.users.sara}`,
      );
      await expect(sara).toBeVisible();
      expect(/\d/u.test(await sara.innerText())).toBe(false);
      expect(
        (await page.locator("body").innerText()).includes(privateTitle),
      ).toBe(false);
      await controls.input.fill(`${written} @Al`);
      await expect(
        page.locator(`#capture-option-desktop-person-${SEED_IDS.users.ali}`),
      ).toBeVisible();
      await controls.input.press("Escape");
      await controls.input.fill(written);
      let posts = 0;
      const rejectSave = async (route: Route) => {
        posts++;
        await unavailable(route);
      };
      await page.route("**/api/tasks", rejectSave);
      await controls.add.click();
      const failure = page
        .locator('[data-tone="error"]')
        .filter({ hasText: copy(locale).saveFailed });
      await expect(failure).toBeVisible();
      expect(posts).toBe(1);
      let contextStatus = 403;
      const deny = (route: Route) => unavailable(route, contextStatus);
      await page.route("**/api/capture/context", deny);
      const denied = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/capture/context" &&
          response.status() === 403,
      );
      await context.setOffline(true);
      await expect(
        controls.form.getByText(copy(locale).offline, { exact: true }),
      ).toBeVisible();
      await context.setOffline(false);
      await denied;
      await expect(
        page.locator("#capture-context-error-desktop"),
      ).toBeVisible();
      await page.locator("#capture-retry-save-desktop").click();
      expect(posts).toBe(1);
      await controls.input.fill(`${written} @Sa`);
      await expect(sara).toHaveCount(0);
      contextStatus = 503;
      const unavailableContext = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/capture/context" &&
          response.status() === 503,
      );
      await page.locator("#capture-retry-context-desktop").click();
      await unavailableContext;
      await expect(sara).toHaveCount(0);
      await expect(controls.add).toBeDisabled();
      await page.unroute("**/api/capture/context", deny);
      await page.locator("#capture-retry-context-desktop").click();
      await expect(sara).toBeVisible();
      await expect(controls.input).toHaveValue(`${written} @Sa`);
    });
  }
});
