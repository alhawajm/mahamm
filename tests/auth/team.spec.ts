import { createHash, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { Prisma, User } from "../../src/generated/prisma/client";
import {
  teamDirectoryDtoSchema,
  teamPersonDtoSchema,
  type TeamCard,
  type TeamDirectoryDto,
  type TeamPersonDto,
} from "../../src/lib/team";
import {
  addCalendarDays,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

type Locale = "en" | "ar";
type Persona = "ali" | "layla" | "omar";
type Theme = "LIGHT" | "DARK";

const database = browserTaskDatabase("P1-08 Team");
const fixture = `team-e2e-${randomUUID()}-`;
const users = SEED_IDS.users;
const subject = users.omar;
const directoryPath = "/team";
const personPath = `${directoryPath}/${subject}`;
const api = `/api${directoryPath}`;
const instant = new Date(SEED_REFERENCE_ISO);
const today = todayInBusinessTz(instant);
const date = calendarDateToStorage(today);
const tomorrow = calendarDateToStorage(addCalendarDays(today, 1));
const headers = { "x-mahamm-test-now": SEED_REFERENCE_ISO };
const expectedCounts = { planned: 2, done: 1, blocked: 1, overdue: 1 };
const preferences = {
  id: true,
  locale: true,
  theme: true,
  updatedAt: true,
} as const;
let originalPreferences: Pick<User, keyof typeof preferences>[] = [];

const before = (minutes: number) =>
  new Date(instant.getTime() - minutes * 60_000);

function work(
  title: string,
  data: Partial<Prisma.TaskUncheckedCreateInput> = {},
) {
  return database.task.create({
    data: {
      id: `${fixture}${randomUUID()}`,
      title,
      ownerId: subject,
      creatorId: subject,
      requesterId: subject,
      acceptance: "ACCEPTED",
      dueDate: tomorrow,
      createdAt: before(24 * 60),
      updatedAt: before(5),
      lastActivityAt: before(5),
      ...data,
    },
    select: { id: true, title: true },
  });
}

async function sharedWork(locale: Locale) {
  const latestStart = before(12);
  const [current, blocked, exactDeadline, plannedDone, unplannedDone, pending] =
    await Promise.all([
      work(locale === "ar" ? "تأكيد هدايا الضيوف" : "Confirm guest gift bags", {
        status: "IN_PROGRESS",
        startedAt: before(120),
        plannedDate: date,
        projectId: SEED_IDS.projects.gala,
      }),
      work(
        locale === "ar"
          ? "إرسال مسودة برنامج الحفل"
          : "Send the event program draft",
        {
          status: "IN_PROGRESS",
          startedAt: before(75),
          isBlocked: true,
          blockedReason: "Waiting for venue access",
          blockedSince: before(20),
          dueDate: date,
          dueTime: "09:59",
        },
      ),
      work(locale === "ar" ? "مراجعة ترتيب القاعة" : "Review the room layout", {
        dueDate: date,
        dueTime: "10:00",
      }),
      work(locale === "ar" ? "مشاركة قائمة الضيوف" : "Share the guest list", {
        status: "DONE",
        plannedDate: date,
        completedAt: before(32),
      }),
      work("Completed outside the day plan", {
        status: "DONE",
        completedAt: before(25),
      }),
      work("Pending fixture", {
        acceptance: "PENDING",
        dueDate: null,
        creatorId: users.ali,
        requesterId: users.ali,
      }),
    ]);
  await database.activity.createMany({
    data: [
      { at: before(120), from: "TODO", to: "IN_PROGRESS" },
      { at: before(98), from: "IN_PROGRESS", to: "TODO" },
      { at: latestStart, from: "TODO", to: "IN_PROGRESS" },
    ].map(({ at, from, to }) => ({
      taskId: current.id,
      actorId: subject,
      type: "STATUS_CHANGED",
      data: { from, to },
      createdAt: at,
    })),
  });
  return {
    current,
    blocked,
    exactDeadline,
    plannedDone,
    unplannedDone,
    pending,
    latestStart,
  };
}

async function addPrivateWork() {
  return Promise.all([
    work("Personal fixture", {
      isPrivate: true,
      status: "IN_PROGRESS",
      startedAt: before(40),
      plannedDate: date,
      dueDate: date,
      dueTime: "07:00",
      isBlocked: true,
      blockedReason: "Personal fixture",
      blockedSince: before(10),
    }),
    work("Personal fixture", {
      isPrivate: true,
      plannedDate: date,
      status: "DONE",
      completedAt: before(15),
    }),
    work("Personal fixture", {
      isPrivate: true,
      ownerId: users.sara,
      creatorId: users.sara,
      requesterId: users.sara,
      isBlocked: true,
      blockedReason: "Personal fixture",
      blockedSince: before(15),
      dueDate: date,
      dueTime: "08:00",
    }),
  ]);
}

async function projection(request: APIRequestContext) {
  const [directoryResponse, personResponse] = await Promise.all([
    request.get(api, { headers }),
    request.get(`/api${personPath}`, { headers }),
  ]);
  for (const response of [directoryResponse, personResponse]) {
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
  }
  const directory = teamDirectoryDtoSchema.parse(
    await directoryResponse.json(),
  );
  const person = teamPersonDtoSchema.parse(await personResponse.json());
  expect(person).not.toHaveProperty("counts");
  const serialized = JSON.stringify({ directory, person });
  return {
    directory,
    person,
    digest: createHash("sha256").update(serialized).digest("hex"),
    includesTask: (taskId: string) => serialized.includes(taskId),
  };
}

async function setSession(
  context: BrowserContext,
  persona: Persona,
  locale: Locale,
  theme: Theme,
) {
  await database.user.update({
    where: { id: users[persona] },
    data: { locale, theme },
  });
  await signInTaskPersona(context.request, persona);
}

async function openDirectory(page: Page, width: 375 | 1440) {
  await page.setViewportSize({ width, height: width === 375 ? 844 : 1000 });
  await page.setExtraHTTPHeaders(headers);
  await page.clock.setFixedTime(instant);
  expect((await page.goto(directoryPath))?.status()).toBe(200);
}

function personLink(card: Locator) {
  return card.locator("[data-team-person-open]");
}

function taskLink(scope: Locator | Page, taskId: string) {
  return scope.locator(`[data-task-open][href="/tasks/${taskId}"]`);
}

const directoryView = (page: Page) => page.locator("[data-team-directory]");
const personView = (page: Page) => page.locator("[data-team-person]");
const visibleCounts = (scope: Locator) => scope.locator("[data-team-counts]");

function section(page: Page, name: "in-progress" | "today" | "week") {
  return personView(page).locator(`[data-team-section="${name}"]`);
}

function cardFor(page: Page, id: string) {
  return directoryView(page).locator(
    `[data-team-card][data-person-id="${id}"]`,
  );
}

async function checkAccessibility(page: Page, locale: Locale, theme: Theme) {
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
  const violations = (await new AxeBuilder({ page }).include("main").analyze())
    .violations;
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

function expectOrder(
  directory: TeamDirectoryDto,
  locale: Locale,
  management: boolean,
) {
  const collator = new Intl.Collator(locale);
  const label = (person: TeamCard) =>
    locale === "ar" ? person.nameAr || person.nameEn : person.nameEn;
  const priority = (person: TeamCard) =>
    management && (person.counts?.blocked ?? 0) > 0 ? 1 : 0;
  const ordered = [...directory.people].sort(
    (a, b) => priority(b) - priority(a) || collator.compare(label(a), label(b)),
  );
  expect(directory.people.map(({ id }) => id)).toEqual(
    ordered.map(({ id }) => id),
  );
}

async function expectCardOrder(page: Page, ids: string[]) {
  const cards = directoryView(page).locator("[data-team-card]");
  await expect
    .poll(() =>
      cards.evaluateAll((items) =>
        items.map((item) => item.getAttribute("data-person-id")),
      ),
    )
    .toEqual(ids);
}

function expectSections(
  person: TeamPersonDto,
  shared: Awaited<ReturnType<typeof sharedWork>>,
) {
  const {
    current,
    blocked,
    exactDeadline,
    plannedDone,
    unplannedDone,
    pending,
    latestStart,
  } = shared;
  expect(person.inProgress.map(({ id }) => id).sort()).toEqual(
    [current.id, blocked.id].sort(),
  );
  expect(person.inProgress.find(({ id }) => id === current.id)?.since).toBe(
    latestStart.toISOString(),
  );
  expect(person.todayTasks.map(({ id }) => id)).toEqual([plannedDone.id]);
  expect(person.weekTasks.map(({ id }) => id)).toContain(exactDeadline.id);
  const displayed = new Set(
    [...person.inProgress, ...person.todayTasks, ...person.weekTasks].map(
      ({ id }) => id,
    ),
  );
  expect(displayed.has(unplannedDone.id)).toBe(false);
  expect(displayed.has(pending.id)).toBe(false);
}

async function expectUnchanged(
  request: APIRequestContext,
  baseline: Awaited<ReturnType<typeof projection>>,
  privateIds: string[],
) {
  const updated = await projection(request);
  expect(updated.digest).toBe(baseline.digest);
  expect(privateIds.some(updated.includesTask)).toBe(false);
}

async function expectMissing(
  request: APIRequestContext,
  realId: string,
  absentId: string,
  endpoint: (id: string) => string,
) {
  const [hidden, absent] = await Promise.all(
    [realId, absentId].map((id) => request.get(endpoint(id), { headers })),
  );
  for (const response of [hidden, absent]) {
    expect(response.status()).toBe(404);
    expect(response.headers()["cache-control"]).toContain("no-store");
  }
  expect(
    createHash("sha256")
      .update(await hidden.text())
      .digest("hex"),
  ).toBe(
    createHash("sha256")
      .update(await absent.text())
      .digest("hex"),
  );
}

test.describe("P1-08 Team", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    await seedDatabase(database);
    originalPreferences = await database.user.findMany({
      where: { id: { in: [users.ali, users.layla, users.omar] } },
      select: preferences,
    });
    const context = await browser.newContext({ baseURL: fixtureOrigin });
    try {
      await signInTaskPersona(context.request, "ali");
      const paths = [
        api,
        `/api${personPath}`,
        personPath,
        `/api/tasks/${SEED_IDS.tasks.blocked}/detail`,
      ];
      const statuses = await Promise.all(
        paths.map((path) => context.request.get(path, { headers })),
      )
        .then((responses) => responses.map((response) => response.status()))
        .catch(() => {
          throw new Error("Could not warm the isolated Team routes.");
        });
      expect(statuses).toEqual([200, 200, 200, 200]);
      const page = await context.newPage();
      await openDirectory(page, 1440);
      await personLink(cardFor(page, subject)).click();
      await expect(page).toHaveURL(new URL(personPath, fixtureOrigin).href);
      expect((await page.goto(`${directoryPath}/${users.ali}`))?.status()).toBe(
        200,
      );
      await taskLink(page, SEED_IDS.tasks.blocked).click();
      await expect(page.locator("[data-task-detail]")).toBeVisible({
        timeout: 30_000,
      });
    } finally {
      await context.close();
    }
  });

  test.afterEach(async () => {
    await database.task.deleteMany({ where: { id: { startsWith: fixture } } });
    await database.user.deleteMany({ where: { id: { startsWith: fixture } } });
  });

  test.afterAll(async () => {
    try {
      for (const { id, ...data } of originalPreferences)
        await database.user.update({ where: { id }, data });
    } finally {
      await database.$disconnect();
    }
  });

  for (const locale of ["en", "ar"] as const) {
    const messages = locale === "ar" ? ar : en;
    const memberWidth = locale === "en" ? 375 : 1440;
    const memberTheme = locale === "en" ? "LIGHT" : "DARK";
    const managerWidth = locale === "en" ? 1440 : 375;
    const managerTheme = locale === "en" ? "DARK" : "LIGHT";
    const ownerName = locale === "ar" ? "عمر" : "Omar";

    test(`${locale}: staff see team work, their own counts, and return from task detail by keyboard`, async ({
      browser,
      page,
      context,
    }) => {
      const shared = await sharedWork(locale);
      const self = await browser.newContext({ baseURL: fixtureOrigin });
      try {
        await setSession(context, "ali", locale, memberTheme);
        await setSession(self, "omar", locale, memberTheme);
        const [member, personal] = await Promise.all([
          projection(context.request),
          projection(self.request),
        ]);
        expect(
          member.directory.people
            .filter(({ counts }) => counts !== null)
            .map(({ id }) => id),
        ).toEqual([users.ali]);
        expect(
          personal.directory.people.find(({ id }) => id === subject)?.counts,
        ).toEqual(expectedCounts);
        expectSections(member.person, shared);
        expectSections(personal.person, shared);
        expectOrder(member.directory, locale, false);
        const privateIds = (await addPrivateWork()).map(({ id }) => id);
        await expectUnchanged(context.request, member, privateIds);
        await expectUnchanged(self.request, personal, privateIds);

        await openDirectory(page, memberWidth);
        await expect(
          directoryView(page).getByRole("heading", {
            name: messages.Team.title,
            exact: true,
            level: 1,
          }),
        ).toBeVisible();
        await expectCardOrder(
          page,
          member.directory.people.map(({ id }) => id),
        );
        const card = cardFor(page, subject);
        const opener = personLink(card);
        await expect(opener).toHaveAccessibleName(ownerName);
        await expect(
          card.getByText(shared.current.title, { exact: true }),
        ).toBeVisible();
        await expect(visibleCounts(card)).toHaveCount(0);
        await expect(visibleCounts(cardFor(page, users.ali))).toBeVisible();
        await checkAccessibility(page, locale, memberTheme);

        await opener.press("Enter");
        await expect(page).toHaveURL(new URL(personPath, fixtureOrigin).href);
        const detail = personView(page);
        await expect(
          detail.getByRole("heading", {
            name: ownerName,
            exact: true,
            level: 1,
          }),
        ).toBeVisible();
        await expect(visibleCounts(detail)).toHaveCount(0);
        const current = taskLink(
          section(page, "in-progress"),
          shared.current.id,
        );
        await expect(current).toBeVisible();
        await expect(
          taskLink(section(page, "today"), shared.plannedDone.id),
        ).toBeVisible();
        await expect(
          taskLink(section(page, "week"), shared.exactDeadline.id),
        ).toBeVisible();
        await expect(
          detail.locator(
            `time[data-team-since][datetime="${shared.latestStart.toISOString()}"]`,
          ),
        ).toBeVisible();
        await expect(taskLink(detail, shared.current.id)).toHaveCount(1);
        for (const id of privateIds)
          await expect(taskLink(detail, id)).toHaveCount(0);
        await checkAccessibility(page, locale, memberTheme);

        await current.press("Enter");
        const panel = page.getByRole("dialog", {
          name: shared.current.title,
          exact: true,
        });
        await expect(panel.locator("[data-task-detail]")).toBeVisible();
        if (memberWidth === 375)
          await panel
            .getByRole("button", {
              name: messages.TaskDetail.back,
              exact: true,
            })
            .press("Enter");
        else await page.keyboard.press("Escape");
        await expect(panel).toHaveCount(0);
        await expect(page).toHaveURL(new URL(personPath, fixtureOrigin).href);
        await expect(current).toBeFocused();
        await detail
          .getByRole("link", { name: messages.Team.back, exact: true })
          .press("Enter");
        await expect(page).toHaveURL(
          new URL(directoryPath, fixtureOrigin).href,
        );

        const selfPage = await self.newPage();
        await openDirectory(selfPage, memberWidth);
        const selfCard = cardFor(selfPage, subject);
        await expect(visibleCounts(selfCard)).toBeVisible();
        await personLink(selfCard).press("Enter");
        const selfDetail = personView(selfPage);
        await expect(selfDetail).toBeVisible();
        await expect(visibleCounts(selfDetail)).toHaveCount(0);
        for (const id of privateIds)
          await expect(taskLink(selfDetail, id)).toHaveCount(0);

        if (locale === "en") {
          const active = taskLink(selfDetail, shared.current.id);
          await active.press("Enter");
          const panel = selfPage.getByRole("dialog", {
            name: shared.current.title,
            exact: true,
          });
          await panel
            .getByRole("button", {
              name: messages.TaskDetail.more,
              exact: true,
            })
            .click();
          const makePrivate = messages.TaskDetail.makePrivate;
          await selfPage
            .getByRole("menuitem", { name: makePrivate, exact: true })
            .click();
          const confirmation = selfPage.getByRole("dialog", {
            name: makePrivate,
            exact: true,
          });
          const [madePrivate] = await Promise.all([
            selfPage.waitForResponse(
              (response) =>
                response.request().method() === "PATCH" &&
                new URL(response.url()).pathname ===
                  `/api/tasks/${shared.current.id}`,
              { timeout: 10_000 },
            ),
            confirmation
              .getByRole("button", { name: makePrivate, exact: true })
              .click(),
          ]);
          expect(madePrivate.status()).toBe(200);
          await expect(confirmation).toHaveCount(0);
          await expect(
            panel.getByText(messages.TaskDetail.private, { exact: true }),
          ).toBeVisible();
          await selfPage.keyboard.press("Escape");
          await expect(panel).toHaveCount(0);
          await expect(selfPage).toHaveURL(
            new URL(personPath, fixtureOrigin).href,
          );
          await expect(active).toHaveCount(0);
          const refreshed = await projection(self.request);
          expect(refreshed.includesTask(shared.current.id)).toBe(false);
          expect(
            refreshed.directory.people.find(({ id }) => id === subject)?.counts,
          ).toEqual({
            ...expectedCounts,
            planned: 1,
          });
        }
      } finally {
        await self.close();
      }
    });

    test(`${locale}: management sees the same shared work, with counts and blocked people first`, async ({
      page,
      context,
    }) => {
      const shared = await sharedWork(locale);
      await setSession(context, "layla", locale, managerTheme);
      const manager = await projection(context.request);
      expect(
        manager.directory.people.find(({ id }) => id === subject)?.counts,
      ).toEqual(expectedCounts);
      expectSections(manager.person, shared);
      expectOrder(manager.directory, locale, true);
      const privateIds = (await addPrivateWork()).map(({ id }) => id);
      await expectUnchanged(context.request, manager, privateIds);

      const inactive = await database.user.create({
        data: {
          id: `${fixture}inactive`,
          microsoftOid: randomUUID(),
          email: `${fixture}inactive@example.invalid`,
          nameEn: "Inactive fixture",
          active: false,
        },
      });
      const missingId = `${fixture}missing`;
      await expectMissing(
        context.request,
        inactive.id,
        missingId,
        (id) => `${api}/${id}`,
      );
      await expectMissing(
        context.request,
        privateIds[0],
        missingId,
        (id) => `/api/tasks/${id}/detail`,
      );
      for (const id of [inactive.id, missingId]) {
        const response = await context.request.get(`${directoryPath}/${id}`, {
          headers,
        });
        expect(response.status()).toBe(404);
      }

      await openDirectory(page, managerWidth);
      await expectCardOrder(
        page,
        manager.directory.people.map(({ id }) => id),
      );
      const card = cardFor(page, subject);
      const opener = personLink(card);
      await expect(visibleCounts(card)).toBeVisible();
      await expect(
        card.getByText(shared.current.title, { exact: true }),
      ).toBeVisible();
      await checkAccessibility(page, locale, managerTheme);
      await opener.press("Enter");
      const detail = personView(page);
      await expect(
        detail.getByRole("heading", { name: ownerName, exact: true, level: 1 }),
      ).toBeVisible();
      await expect(visibleCounts(detail)).toHaveCount(0);
      await checkAccessibility(page, locale, managerTheme);
      for (const id of privateIds)
        await expect(taskLink(detail, id)).toHaveCount(0);

      if (locale === "en") {
        const active = taskLink(
          section(page, "in-progress"),
          shared.current.id,
        );
        await active.press("Enter");
        const panel = page.getByRole("dialog", {
          name: shared.current.title,
          exact: true,
        });
        await expect(panel.locator("[data-task-detail]")).toBeVisible();
        await panel
          .getByRole("button", { name: messages.Ui.status.menu })
          .click();
        const [paused] = await Promise.all([
          page.waitForResponse(
            (response) =>
              response.request().method() === "POST" &&
              new URL(response.url()).pathname ===
                `/api/tasks/${shared.current.id}/status`,
            { timeout: 10_000 },
          ),
          page
            .getByRole("menuitem", {
              name: messages.MyDay.action.PAUSE,
              exact: true,
            })
            .click(),
        ]);
        expect(paused.status()).toBe(200);
        await expect(
          panel.getByRole("button", {
            name: `${messages.Ui.status.TODO} · ${messages.Ui.status.menu}`,
            exact: true,
          }),
        ).toBeEnabled();
        await expect(page.getByRole("menu")).toHaveCount(0);
        await panel
          .getByRole("button", { name: messages.TaskDetail.back, exact: true })
          .press("Enter");
        await expect(panel).toHaveCount(0);
        await expect(page).toHaveURL(new URL(personPath, fixtureOrigin).href);
        await expect(active).toHaveCount(0);
        await expect(
          taskLink(section(page, "today"), shared.current.id),
        ).toBeVisible();
      }
    });
  }
});
