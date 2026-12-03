import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test,
  type Browser,
  type Locator,
  type Page,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import type { Prisma } from "../../src/generated/prisma/client";
import {
  personalStatsActorHeader,
  personalStatsSchema,
} from "../../src/lib/personal-stats";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("Personal stats");
const fixtureId = `p303-${randomUUID()}`;
const subjectId = SEED_IDS.users.ali;
const apiPath = `/api/stats/${subjectId}`;
const peerPath = `/stats/${subjectId}`;
const fixedNow = new Date(SEED_REFERENCE_ISO);
const copy = { en, ar };

type Locale = keyof typeof copy;
type Persona = keyof typeof SEED_IDS.users;

function completion(
  id: string,
  completedAt: string,
  options: Pick<Prisma.TaskCreateManyInput, "acceptance" | "isPrivate"> = {},
): Prisma.TaskCreateManyInput {
  const created = new Date("2026-10-18T05:00:00.000Z");
  return {
    id: `${fixtureId}-${id}`,
    title: `Stats fixture ${id}`,
    ownerId: subjectId,
    creatorId: subjectId,
    requesterId: subjectId,
    status: "DONE",
    acceptance: "ACCEPTED",
    dueDate: calendarDateToStorage(completedAt.slice(0, 10)),
    completedAt: new Date(completedAt),
    createdAt: created,
    updatedAt: created,
    lastActivityAt: created,
    ...options,
  };
}

test.beforeAll(async () => {
  await seedDatabase(database);
  const thisWeek = "2026-10-26T07:00:00.000Z";
  const previousWeek = "2026-10-20T07:00:00.000Z";
  await database.task.createMany({
    data: [
      completion("shared-current", thisWeek),
      completion("private-current", thisWeek, { isPrivate: true }),
      // A completion-shaped pending row probes the acceptance filter independently.
      completion("pending-current", thisWeek, { acceptance: "PENDING" }),
      completion("shared-previous", previousWeek),
      completion("private-previous", previousWeek, { isPrivate: true }),
      completion("pending-previous", previousWeek, { acceptance: "PENDING" }),
    ],
  });
});

test.afterAll(async () => {
  await database.task.deleteMany({ where: { id: { startsWith: fixtureId } } });
  await database.$disconnect();
});

async function withPersona(
  browser: Browser,
  persona: Persona,
  locale: Locale,
  exercise: (page: Page) => Promise<void>,
) {
  const id = SEED_IDS.users[persona];
  const touch = locale === "ar";
  const preferences = await database.user.findUniqueOrThrow({
    where: { id },
    select: { locale: true, theme: true, updatedAt: true },
  });
  const context = await browser.newContext({
    baseURL: fixtureOrigin,
    viewport: touch
      ? { width: 375, height: 844 }
      : { width: 1440, height: 1000 },
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: "reduce",
    extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
  });
  try {
    await database.user.update({
      where: { id },
      data: { locale, theme: touch ? "DARK" : "LIGHT" },
    });
    await signInTaskPersona(context.request, persona);
    const page = await context.newPage();
    await page.clock.setFixedTime(fixedNow);
    await exercise(page);
  } finally {
    await context.close();
    await database.user.update({ where: { id }, data: preferences });
  }
}

function activate(locator: Locator, touch: boolean) {
  return touch ? locator.tap() : locator.press("Enter");
}

async function openAuthenticated(page: Page, path: string) {
  // The capture context is requested by the mounted shell, after hydration.
  const [, document] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.ok() &&
        new URL(response.url()).pathname === "/api/capture/context",
    ),
    page.goto(path, { waitUntil: "domcontentloaded" }),
  ]);
  expect(document?.status()).toBe(200);
}

async function verifyStats(
  page: Page,
  locale: Locale,
  viewer: Persona,
  count: number,
) {
  const html = page.locator("html");
  const touch = locale === "ar";
  const stats = page.locator("[data-personal-stats]");
  await expect(html).toHaveAttribute("lang", locale);
  await expect(html).toHaveAttribute("dir", touch ? "rtl" : "ltr");
  await expect(html).toHaveAttribute("data-theme", touch ? "dark" : "light");
  await expect(stats.locator("[data-personal-stat]")).toHaveCount(4);
  await expect(stats.locator('[data-personal-stat="done"] bdi')).toHaveText(
    String(count),
  );
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);

  const response = await page.request.get(apiPath, {
    headers: { [personalStatsActorHeader]: SEED_IDS.users[viewer] },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const result = personalStatsSchema.parse(await response.json());
  expect(result.actorId).toBe(SEED_IDS.users[viewer]);
  expect(result.subject.id).toBe(subjectId);
  expect(result.metrics.today).toBe("2026-10-28");
  expect(result.metrics.doneThisWeek).toBe(count);
  expect(result.metrics.doneThisMonth).toBe(count * 2);
  expect(result.metrics.completedByWeek).toHaveLength(12);
  expect(result.metrics.completedByWeek.at(-1)).toEqual({
    weekStart: "2026-10-18",
    count,
  });
}

async function verifyChart(page: Page, locale: Locale, count: number) {
  const touch = locale === "ar";
  const labels = copy[locale].OverviewDashboard.charts;
  const chart = page.locator('[data-overview-chart="completion"]');
  const plot = chart.getByRole("group", { name: labels.completionTitle });
  const marks = chart.locator("[data-chart-mark]");
  const point = chart.locator("[data-chart-point]");
  await expect(plot).toBeVisible();
  await expect(marks).toHaveCount(12);
  if (touch) {
    await marks.first().tap();
    const first = await point.innerText();
    await marks.last().tap();
    await expect(point).not.toHaveText(first);
    const firstBox = await marks.first().boundingBox();
    const lastBox = await marks.last().boundingBox();
    expect(firstBox?.x ?? 0).toBeGreaterThan(lastBox?.x ?? 0);
  } else {
    await plot.press("Home");
    const first = await point.innerText();
    await plot.press("ArrowRight");
    await expect(point).not.toHaveText(first);
  }

  await activate(
    chart.getByRole("button", { name: labels.viewTable, exact: true }),
    touch,
  );
  const table = chart.getByRole("table", { name: labels.completionTitle });
  await expect(table.getByRole("row")).toHaveCount(13);
  await expect(table.getByRole("row").last().getByRole("cell")).toHaveText(
    String(count),
  );
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  await activate(
    chart.getByRole("button", { name: labels.viewChart, exact: true }),
    touch,
  );
  await expect(table).toHaveCount(0);
  await expect(plot).toBeVisible();
}

for (const locale of ["en", "ar"] as const) {
  const messages = copy[locale];
  const touch = locale === "ar";

  test(`${locale}: self and management can read personal stats through their allowed entry points`, async ({
    browser,
  }) => {
    test.setTimeout(180_000);

    await withPersona(browser, "ali", locale, async (page) => {
      await openAuthenticated(page, "/");
      const account = page.locator(
        touch ? "#phone-account-menu-trigger" : "#account-menu-trigger",
      );
      await activate(account, touch);
      await expect(account).toHaveAttribute("aria-expanded", "true");
      const link = page.getByRole("link", {
        name: messages.PersonalStats.title,
        exact: true,
      });
      await expect(link).toHaveAttribute("href", "/stats");
      await Promise.all([
        page.waitForURL("/stats", { timeout: 35_000 }),
        activate(link, touch),
      ]);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        messages.PersonalStats.title,
      );
      await verifyStats(page, locale, "ali", 2);
      await verifyChart(page, locale, 2);
    });

    await withPersona(browser, "yousif", locale, async (page) => {
      await openAuthenticated(page, `/team/${subjectId}`);
      const personView = page.locator("[data-team-person]");
      const link = personView.getByRole("link", {
        name: messages.PersonalStats.openPersonStats,
        exact: true,
      });
      await expect(link).toHaveAttribute("href", peerPath);
      await Promise.all([
        page.waitForURL(peerPath, { timeout: 35_000 }),
        activate(link, touch),
      ]);
      const heading = page.getByRole("heading", { level: 1 });
      const subject = await database.user.findUniqueOrThrow({
        where: { id: subjectId },
        select: { nameEn: true, nameAr: true },
      });
      await expect(heading).toContainText(
        locale === "ar" ? (subject.nameAr ?? subject.nameEn) : subject.nameEn,
      );
      await verifyStats(page, locale, "yousif", 1);
    });
  });
}

test("signed-out visitors and other members cannot open a person's stats", async ({
  browser,
}) => {
  const visitor = await browser.newContext({ baseURL: fixtureOrigin });
  try {
    const result = await visitor.request.get(peerPath, { maxRedirects: 0 });
    expect(result.status()).toBe(307);
    expect(new URL(result.headers().location, fixtureOrigin).pathname).toBe(
      "/sign-in",
    );
    const response = await visitor.request.get(apiPath, {
      headers: { [personalStatsActorHeader]: subjectId },
    });
    expect(response.status()).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "UNAUTHENTICATED" },
    });
  } finally {
    await visitor.close();
  }

  await withPersona(browser, "noor", "en", async (page) => {
    await page.goto(`/team/${subjectId}`, { waitUntil: "domcontentloaded" });
    await expect(
      page
        .locator("[data-team-person]")
        .getByRole("heading", { name: "Ali", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: en.PersonalStats.openPersonStats,
        exact: true,
      }),
    ).toHaveCount(0);
    expect((await page.goto(peerPath))?.status()).toBe(403);
    const response = await page.request.get(apiPath, {
      headers: { [personalStatsActorHeader]: SEED_IDS.users.noor },
    });
    expect(response.status()).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "FORBIDDEN" },
    });
  });
});
