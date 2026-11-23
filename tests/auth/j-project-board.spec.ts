import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { Prisma, User } from "../../src/generated/prisma/client";
import { projectBoardDtoSchema } from "../../src/lib/project-board";
import { taskDtoSchema } from "../../src/lib/tasks";
import {
  addCalendarDays,
  calendarDateToStorage,
  deadlineInstant,
  todayInBusinessTz,
} from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

type Locale = "en" | "ar";
type Theme = "LIGHT" | "DARK";
type Persona = "ali" | "layla";
const lanes = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"] as const;
type Lane = (typeof lanes)[number];
type View = "LIST" | "BOARD";

const database = browserTaskDatabase("P1-09 Project Board");
const prefix = `board-e2e-${randomUUID()}-`;
const users = SEED_IDS.users;
const instant = new Date(SEED_REFERENCE_ISO);
const today = todayInBusinessTz(instant);
const due = calendarDateToStorage(addCalendarDays(today, 1));
const created = deadlineInstant(addCalendarDays(today, -8), "08:00");
const firstBoardDay = deadlineInstant(addCalendarDays(today, -6), "00:00");
const viewApi = "/api/me/project-view";
const headers = { "x-mahamm-test-now": SEED_REFERENCE_ISO };
const preferences = {
  id: true,
  locale: true,
  theme: true,
  updatedAt: true,
  projectView: true,
} as const;
let originalPreferences: Pick<User, keyof typeof preferences>[] = [];

const messages = (locale: Locale) => (locale === "ar" ? ar : en);
const projectPath = (id: string) => `/projects/${id}`;
const boardPath = (id: string) => `/api${projectPath(id)}/board`;
const lane = (page: Page, state: Lane) =>
  page.locator(`[data-board-lane="${state}"]`);
const card = (within: Page | Locator, id: string) =>
  within.locator(`[data-board-task="${id}"]`);
const handle = (within: Locator) => within.locator("[data-board-drag-handle]");
const move = (within: Locator) => within.locator("[data-board-move]");
const dragging = (page: Page) =>
  page.locator("[data-project-board][data-board-dragging=true]");
const view = (page: Page, mode: View) =>
  page.locator(`[data-project-view="${mode}"]`);
const statusWrites = (page: Page, id: string) =>
  page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === boardPath(id) &&
      response.request().method() === "POST",
    { timeout: 10_000 },
  );

async function fixtureProject(name: string) {
  return database.project.create({
    data: {
      id: `${prefix}${randomUUID()}`,
      name,
      ownerId: users.ali,
      createdAt: created,
      updatedAt: created,
    },
    select: { id: true, name: true },
  });
}

function fixtureTask(
  projectId: string,
  title: string,
  options: Partial<Prisma.TaskUncheckedCreateInput> = {},
) {
  return database.task.create({
    data: {
      id: `${prefix}${randomUUID()}`,
      projectId,
      title,
      ownerId: users.ali,
      creatorId: users.ali,
      requesterId: users.ali,
      dueDate: due,
      createdAt: created,
      updatedAt: created,
      lastActivityAt: created,
      ...options,
    },
    select: { id: true, title: true },
  });
}

async function session(
  context: BrowserContext,
  persona: Persona,
  locale: Locale,
  theme: Theme,
  projectView: View = "LIST",
) {
  await database.user.update({
    where: { id: users[persona] },
    data: { locale, theme, projectView },
  });
  await signInTaskPersona(context.request, persona);
}

async function openProject(
  page: Page,
  project: { id: string; name: string },
  width: 375 | 1440,
) {
  await page.setViewportSize({ width, height: width === 375 ? 844 : 1000 });
  await page.setExtraHTTPHeaders(headers);
  await page.clock.setFixedTime(instant);
  expect((await page.goto(projectPath(project.id)))?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    project.name,
  );
}

async function switchView(
  page: Page,
  mode: View,
  activate?: (toggle: Locator) => Promise<void>,
) {
  const toggle = view(page, mode);
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === viewApi &&
        response.request().method() === "PATCH",
      { timeout: 10_000 },
    ),
    activate ? activate(toggle) : toggle.click(),
  ]);
  expect(saved.status()).toBe(200);
  expect(await saved.json()).toEqual({ projectView: mode });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  if (mode === "BOARD") await expect(lane(page, "TODO")).toBeVisible();
  else await expect(page.locator("#project-tasks")).toBeVisible();
}

async function verifyAccessible(page: Page, locale: Locale, theme: Theme) {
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
  const { violations } = await new AxeBuilder({ page })
    .include("main")
    .analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

async function verifyLaneOrder(page: Page, locale: Locale) {
  const columns = page.locator("[data-board-lane]");
  await expect(columns).toHaveCount(lanes.length);
  expect(
    await columns.evaluateAll((items) =>
      items.map((item) => item.getAttribute("data-board-lane")),
    ),
  ).toEqual(lanes);
  const positions = await columns.evaluateAll((items) =>
    items.map((item) => item.getBoundingClientRect().left),
  );
  expect(positions).toEqual(
    [...positions].sort((a, b) => (locale === "ar" ? b - a : a - b)),
  );
  expect(new Set(positions).size).toBe(lanes.length);
}

async function pointerDrag(page: Page, from: Locator, to: Locator) {
  await from.scrollIntoViewIfNeeded();
  const start = await from.boundingBox();
  const target = await to.boundingBox();
  if (!start || !target)
    throw new Error("The Board drag geometry is unavailable.");
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x + 12, y, { steps: 3 });
    await expect(dragging(page)).toBeVisible();
    await page.mouse.move(
      target.x + target.width / 2,
      target.y + target.height / 2,
      { steps: 12 },
    );
  } finally {
    await page.mouse.up();
  }
}

async function verifyMove(
  page: Page,
  projectId: string,
  taskId: string,
  from: Lane,
  to: Lane,
  action: "START" | "APPROVE" | "COMPLETE",
  interaction: () => Promise<void>,
) {
  const [saved] = await Promise.all([
    statusWrites(page, projectId),
    interaction(),
  ]);
  expect(saved.request().postDataJSON()).toMatchObject({
    taskId,
    from,
    to,
    command: { action },
  });
  expect(saved.status()).toBe(200);
  expect(taskDtoSchema.parse(await saved.json())).toMatchObject({
    id: taskId,
    status: to,
  });
  await expect(card(lane(page, to), taskId)).toBeVisible();
  await expect(card(lane(page, from), taskId)).toHaveCount(0);
  expect(
    await database.task.findUniqueOrThrow({
      where: { id: taskId },
      select: { status: true },
    }),
  ).toEqual({ status: to });
  expect(
    await database.activity.findMany({
      where: { taskId, type: "STATUS_CHANGED" },
      select: { data: true },
    }),
  ).toEqual([{ data: expect.objectContaining({ from, to, action }) }]);
}

async function taskDetail(page: Page, task: { id: string; title: string }) {
  await card(page, task.id)
    .getByRole("link", { name: task.title, exact: true })
    .click();
  const detail = page.getByRole("dialog", { name: task.title, exact: true });
  await expect(detail.locator("[data-task-detail]")).toBeVisible();
  return detail;
}

test.describe("P1-09 Project Board", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    await seedDatabase(database);
    originalPreferences = await database.user.findMany({
      where: { id: { in: [users.ali, users.layla] } },
      select: preferences,
    });
    const context = await browser.newContext({ baseURL: fixtureOrigin });
    try {
      await signInTaskPersona(context.request, "ali");
      const project = SEED_IDS.projects.gala;
      const [board, detail, preference, missing, taskPage] = await Promise.all([
        context.request.get(boardPath(project), { headers }),
        context.request.get(`/api/tasks/${SEED_IDS.tasks.blocked}/detail`, {
          headers,
        }),
        context.request.get(viewApi),
        context.request.post(boardPath(project), {
          headers: { ...headers, Origin: fixtureOrigin },
          data: {
            taskId: `${prefix}missing`,
            from: "TODO",
            to: "IN_PROGRESS",
            command: { action: "START" },
          },
        }),
        context.request.get(`/tasks/${SEED_IDS.tasks.blocked}`),
      ]);
      expect(
        [board, detail, preference, missing, taskPage].map((response) =>
          response.status(),
        ),
      ).toEqual([200, 200, 200, 404, 200]);
      const page = await context.newPage();
      await page.setExtraHTTPHeaders(headers);
      expect((await page.goto(projectPath(project)))?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test.afterEach(async () => {
    await database.notification.deleteMany({
      where: { taskId: { startsWith: prefix } },
    });
    await database.task.deleteMany({ where: { id: { startsWith: prefix } } });
    await database.project.deleteMany({
      where: { id: { startsWith: prefix } },
    });
    for (const { id, ...data } of originalPreferences)
      await database.user.update({ where: { id }, data });
  });

  test.afterAll(async () => {
    await database.$disconnect();
  });

  test("en desktop: pointer drag persists, Board view follows the account, and List retains work history", async ({
    browser,
    context,
    page,
  }) => {
    const project = await fixtureProject("Sponsor lunch");
    const [open, recent, earlier, dropped, hidden, pending, declined] =
      await Promise.all([
        fixtureTask(project.id, "Check the seating plan"),
        fixtureTask(project.id, "Set the welcome area", {
          status: "DONE",
          completedAt: firstBoardDay,
        }),
        fixtureTask(project.id, "Book the welcome area", {
          status: "DONE",
          completedAt: new Date(firstBoardDay.getTime() - 1),
        }),
        fixtureTask(project.id, "Use the former seating plan", {
          status: "DROPPED",
          droppedAt: instant,
          dropReason: "The floor plan changed.",
        }),
        fixtureTask(project.id, "Private board fixture", {
          ownerId: users.sara,
          creatorId: users.sara,
          requesterId: users.sara,
          isPrivate: true,
        }),
        fixtureTask(project.id, "Pending board fixture", {
          ownerId: users.sara,
          acceptance: "PENDING",
        }),
        fixtureTask(project.id, "Declined board fixture", {
          ownerId: users.sara,
          acceptance: "DECLINED",
        }),
      ]);
    await session(context, "ali", "en", "LIGHT");
    await openProject(page, project, 1440);
    const list = page.locator("#project-tasks");
    await expect(list).toBeVisible();
    await expect(view(page, "LIST")).toHaveAttribute("aria-pressed", "true");
    await expect(lane(page, "TODO")).toHaveCount(0);
    const preferenceRoute = `**${viewApi}`;
    let requestStarted = () => {};
    let releaseSave = () => {};
    const savingPreference = new Promise<void>((resolve) => {
      requestStarted = resolve;
    });
    const allowSave = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await page.route(preferenceRoute, async (route) => {
      if (route.request().method() === "PATCH") {
        requestStarted();
        await allowSave;
      }
      return route.continue();
    });
    try {
      await switchView(page, "BOARD", async (toggle) => {
        await toggle.press("Enter");
        await savingPreference;
        await expect(toggle).toHaveAttribute("aria-disabled", "true");
        await expect(toggle).toBeFocused();
        releaseSave();
      });
      await expect(view(page, "BOARD")).toBeFocused();
    } finally {
      releaseSave();
      await page.unroute(preferenceRoute);
    }
    await verifyLaneOrder(page, "en");
    await verifyAccessible(page, "en", "LIGHT");
    await expect(card(lane(page, "DONE"), recent.id)).toBeVisible();
    for (const task of [earlier, dropped, hidden, pending, declined])
      await expect(card(page, task.id)).toHaveCount(0);
    const read = await context.request.get(boardPath(project.id), { headers });
    expect(read.status()).toBe(200);
    expect(read.headers()["cache-control"]).toContain("no-store");
    const body = projectBoardDtoSchema.parse(await read.json());
    expect({ actorId: body.actorId, now: body.now }).toEqual({
      actorId: users.ali,
      now: SEED_REFERENCE_ISO,
    });
    const visible = new Set(body.project.tasks.map(({ id }) => id));
    expect(visible).toEqual(new Set([open.id, recent.id]));

    const beforeMove = await taskDetail(page, open);
    await expect(
      beforeMove.getByText(en.Ui.status.TODO, { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(beforeMove).toHaveCount(0);
    await verifyMove(
      page,
      project.id,
      open.id,
      "TODO",
      "IN_PROGRESS",
      "START",
      () =>
        pointerDrag(
          page,
          handle(card(lane(page, "TODO"), open.id)),
          lane(page, "IN_PROGRESS").getByRole("heading"),
        ),
    );
    const afterMove = await taskDetail(page, open);
    await expect(
      afterMove.getByRole("button", {
        name: `${en.Ui.status.IN_PROGRESS} · ${en.Ui.status.menu}`,
        exact: true,
      }),
    ).toBeEnabled();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await afterMove
      .getByRole("button", { name: en.TaskDetail.back, exact: true })
      .press("Enter");
    await expect(afterMove).toHaveCount(0);

    const sameAccount = await browser.newContext({ baseURL: fixtureOrigin });
    const otherAccount = await browser.newContext({ baseURL: fixtureOrigin });
    try {
      const otherProject = await fixtureProject("Site review");
      await signInTaskPersona(sameAccount.request, "ali");
      const same = await sameAccount.newPage();
      await openProject(same, otherProject, 1440);
      await expect(lane(same, "TODO")).toBeVisible();
      await session(otherAccount, "layla", "en", "LIGHT");
      const other = await otherAccount.newPage();
      await openProject(other, project, 1440);
      await expect(other.locator("#project-tasks")).toBeVisible();
      await expect(lane(other, "TODO")).toHaveCount(0);
    } finally {
      await Promise.all([sameAccount.close(), otherAccount.close()]);
    }

    await switchView(page, "LIST");
    const progress = list.getByRole("region", {
      name: en.Ui.status.IN_PROGRESS,
      exact: true,
    });
    await expect(
      progress.getByRole("link", { name: open.title }),
    ).toBeVisible();
    for (const [status, task] of [
      ["DONE", earlier],
      ["DROPPED", dropped],
    ] as const) {
      const section = list.getByRole("region", {
        name: en.Ui.status[status],
        exact: true,
      });
      await section.getByRole("button").click();
      await expect(
        section.getByRole("link", { name: task.title, exact: true }),
      ).toBeVisible();
    }
    for (const task of [hidden, pending, declined])
      await expect(list.locator(`[data-task-id="${task.id}"]`)).toHaveCount(0);
  });

  test("ar desktop: RTL keyboard drag reaches Done only for the chosen reviewer", async ({
    context,
    page,
  }) => {
    const project = await fixtureProject("تصميم الإضاءة");
    const [review, anotherReviewer] = await Promise.all([
      fixtureTask(project.id, "تأكيد خطة الإضاءة", {
        status: "IN_REVIEW",
        reviewerId: users.layla,
        startedAt: created,
      }),
      fixtureTask(project.id, "مراجعة تصميم الدعوات", {
        status: "IN_REVIEW",
        reviewerId: users.ali,
        startedAt: created,
      }),
    ]);
    await session(context, "layla", "ar", "DARK", "BOARD");
    await openProject(page, project, 1440);
    await verifyLaneOrder(page, "ar");
    await verifyAccessible(page, "ar", "DARK");
    const readOnly = card(lane(page, "IN_REVIEW"), anotherReviewer.id);
    await expect(
      readOnly.getByRole("link", { name: anotherReviewer.title, exact: true }),
    ).toBeVisible();
    await expect(handle(readOnly)).toHaveCount(0);
    await expect(move(readOnly)).toHaveCount(0);
    const drag = handle(card(lane(page, "IN_REVIEW"), review.id));
    await drag.focus();
    await page.keyboard.press("Space");
    await expect(dragging(page)).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Escape");
    await expect(dragging(page)).toHaveCount(0);
    await expect(drag).toBeFocused();
    await expect(card(lane(page, "DONE"), review.id)).toHaveCount(0);
    await verifyMove(
      page,
      project.id,
      review.id,
      "IN_REVIEW",
      "DONE",
      "APPROVE",
      async () => {
        await drag.focus();
        await page.keyboard.press("Space");
        await expect(dragging(page)).toBeVisible();
        await page.keyboard.press("ArrowLeft");
        await expect(lane(page, "DONE")).toHaveAttribute(
          "data-drop-target",
          "true",
        );
        await page.keyboard.press("Space");
      },
    );
    await expect(handle(card(lane(page, "DONE"), review.id))).toBeFocused();

    const detail = await taskDetail(page, review);
    const [reopened] = await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
            `/api/tasks/${review.id}/status` &&
          response.request().method() === "POST",
        { timeout: 10_000 },
      ),
      detail
        .getByRole("button", { name: ar.MyDay.action.REOPEN, exact: true })
        .click(),
    ]);
    expect(reopened.status()).toBe(200);
    await expect(
      detail.getByText(ar.Ui.status.TODO, { exact: true }),
    ).toBeVisible();
    await detail
      .getByRole("button", { name: ar.TaskDetail.back, exact: true })
      .click();
    await expect(detail).toHaveCount(0);
    await expect(card(lane(page, "TODO"), review.id)).toBeVisible();
    await expect(card(lane(page, "DONE"), review.id)).toHaveCount(0);
  });

  test.describe("phone tap-to-move", () => {
    test.use({ hasTouch: true, isMobile: true });

    for (const locale of ["en", "ar"] as const) {
      test(`${locale} phone: the Move menu completes work with touch`, async ({
        context,
        page,
      }) => {
        const project = await fixtureProject(
          locale === "ar" ? "دليل الضيوف" : "Guest handbook",
        );
        const open = await fixtureTask(
          project.id,
          locale === "ar" ? "تأكيد معلومات الوصول" : "Confirm arrival details",
        );
        const theme = locale === "ar" ? "LIGHT" : "DARK";
        await session(context, "ali", locale, theme, "BOARD");
        await openProject(page, project, 375);
        await expect(card(lane(page, "TODO"), open.id)).toBeVisible();
        await verifyAccessible(page, locale, theme);
        async function chooseDone() {
          await move(card(lane(page, "TODO"), open.id)).tap();
          const destination = page.locator('[data-board-destination="DONE"]');
          await expect(destination).toHaveAccessibleName(
            messages(locale).Ui.status.DONE,
          );
          await destination.tap();
        }
        if (locale === "en") {
          const pattern = `**${boardPath(project.id)}`;
          let release = () => {};
          const gate = new Promise<void>((resolve) => {
            release = resolve;
          });
          await page.route(pattern, async (route) => {
            if (route.request().method() !== "POST") return route.continue();
            await gate;
            return route.fulfill({
              status: 503,
              json: {
                error: {
                  code: "UNAVAILABLE",
                  messageKey: "TaskErrors.unavailable",
                },
              },
            });
          });
          try {
            const [failed] = await Promise.all([
              statusWrites(page, project.id),
              (async () => {
                await chooseDone();
                await expect(card(lane(page, "DONE"), open.id)).toHaveCount(1);
                release();
              })(),
            ]);
            expect(failed.status()).toBe(503);
            await expect(card(lane(page, "TODO"), open.id)).toBeVisible();
            await expect(card(lane(page, "DONE"), open.id)).toHaveCount(0);
            const feedback = page.locator('[data-tone="error"]').filter({
              has: page.getByRole("button", {
                name: messages(locale).Capture.closeToast,
              }),
            });
            await expect(feedback).toBeVisible();
          } finally {
            release();
            await page.unroute(pattern);
          }
        }
        await verifyMove(
          page,
          project.id,
          open.id,
          "TODO",
          "DONE",
          "COMPLETE",
          chooseDone,
        );
      });
    }
  });
});
