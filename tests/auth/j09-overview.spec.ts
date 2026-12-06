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
import { overviewAttentionActorHeader } from "../../src/lib/overview-attention";
import {
  overviewDashboardSchema,
  overviewTileDataSchema,
  type OverviewTile,
} from "../../src/lib/overview-dashboard";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const dashboardPath = "/api/overview/dashboard";
const database = browserTaskDatabase("J9 Overview");
const seedTime = new Date(SEED_REFERENCE_ISO);
const tiles = ["done", "onTime", "late", "blocked"] as const;
const chartNames = ["completion", "workload"] as const;
const copyByLocale = { en, ar };
const personas = { en: "yousif", ar: "hassan" } as const;

type Locale = keyof typeof copyByLocale;
type Theme = "LIGHT" | "DARK";
type Persona = keyof typeof SEED_IDS.users;

test.beforeAll(async () => {
  await seedDatabase(database);
});

test.afterAll(async () => {
  await database.$disconnect();
});

async function withPersona(
  browser: Browser,
  options: {
    persona: Persona;
    locale: Locale;
    theme: Theme;
    width: 375 | 1440;
    touch?: boolean;
  },
  exercise: (page: Page) => Promise<void>,
) {
  const { persona, locale, theme, width, touch } = options;
  const id = SEED_IDS.users[persona];
  const preferences = await database.user.findUniqueOrThrow({
    where: { id },
    select: { locale: true, theme: true, updatedAt: true },
  });
  const context = await browser.newContext({
    baseURL: fixtureOrigin,
    viewport: { width, height: width === 375 ? 844 : 1000 },
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: "reduce",
    extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
  });
  try {
    await database.user.update({ where: { id }, data: { locale, theme } });
    await signInTaskPersona(context.request, persona);
    const page = await context.newPage();
    await page.clock.setFixedTime(seedTime);
    await exercise(page);
  } finally {
    await context.close();
    await database.user.update({ where: { id }, data: preferences });
  }
}

function readDashboard(page: Page, tile?: OverviewTile) {
  return page.waitForResponse(
    (response) => {
      const url = new URL(response.url());
      return (
        response.request().method() === "GET" &&
        url.pathname === dashboardPath &&
        url.searchParams.get("tile") === (tile ?? null)
      );
    },
    { timeout: 45_000 },
  );
}

async function openOverview(page: Page) {
  const [response, document] = await Promise.all([
    readDashboard(page),
    page.goto("/overview", { waitUntil: "domcontentloaded", timeout: 45_000 }),
  ]);
  expect(document?.status()).toBe(200);
  expect(response.status()).toBe(200);
  const summary = overviewDashboardSchema.parse(await response.json());
  await expect(page.locator("[data-overview-tile]")).toHaveCount(4);
  return summary;
}

async function checkLayout(page: Page, locale: Locale, theme: Theme) {
  const html = page.locator("html");
  await expect(html).toHaveAttribute("lang", locale);
  await expect(html).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
  await expect(html).toHaveAttribute("data-theme", theme.toLowerCase());
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
}

async function checkAxe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(
    violations.filter(
      ({ impact }) => impact === "serious" || impact === "critical",
    ),
  ).toEqual([]);
}

function fixtures(locale: Locale, prefix: string) {
  const ownerId = SEED_IDS.users.ali;
  const requesterId = SEED_IDS.users.layla;
  const titles =
    locale === "ar"
      ? {
          done: "تجهيز ملاحظات هذا الأسبوع",
          onTime: "تحديث دليل الأسبوع الماضي",
          late: "تأكيد موعد القاعة",
          blocked: "إكمال ملف رهن وصول المستندات",
          private: "ملاحظات زميل خاصة",
          pending: "طلب موعد بانتظار الموافقة",
        }
      : {
          done: "Prepare this week's notes",
          onTime: "Update last week's guide",
          late: "Confirm the room date",
          blocked: "Finish the file when documents arrive",
          private: "A colleague's private notes",
          pending: "Room request awaiting acceptance",
        };
  const openedAt = new Date("2026-09-29T07:00:00.000Z");

  function task(
    name: keyof typeof titles,
    date: string,
    details: Partial<Prisma.TaskCreateManyInput> = {},
  ): Prisma.TaskCreateManyInput {
    return {
      id: `${prefix}-${name}`,
      title: titles[name],
      ownerId,
      creatorId: ownerId,
      requesterId: ownerId,
      acceptance: "ACCEPTED",
      status: "TODO",
      dueDate: calendarDateToStorage(date),
      createdAt: openedAt,
      updatedAt: openedAt,
      lastActivityAt: openedAt,
      ...details,
    };
  }

  const done = task("done", "2026-10-27", {
    status: "DONE",
    completedAt: new Date("2026-10-26T07:00:00.000Z"),
  });
  const onTime = task("onTime", "2026-10-21", {
    status: "DONE",
    completedAt: new Date("2026-10-22T07:00:00.000Z"),
  });
  const late = task("late", "2026-10-05");
  const blocked = task("blocked", "2026-10-29", {
    isBlocked: true,
    blockedSince: new Date("2026-10-25T07:00:00.000Z"),
    blockedReason: "Waiting for documents",
  });
  const privateTask = task("private", "2026-10-04", { isPrivate: true });
  const pending = task("pending", "2026-10-04", {
    acceptance: "PENDING",
    creatorId: requesterId,
    requesterId,
  });
  const extraLate = Array.from({ length: 6 }, (_, index) =>
    task("late", "2026-10-12", {
      id: `${prefix}-extra-${index}`,
      title: `${titles.late} ${index + 1}`,
    }),
  );
  return { done, onTime, late, blocked, privateTask, pending, extraLate };
}

function activate(control: Locator, touch: boolean) {
  return touch ? control.tap() : control.press("Enter");
}

for (const locale of ["en", "ar"] as const) {
  const copy = copyByLocale[locale];
  const persona = personas[locale];
  const touch = locale === "ar";

  test(`${locale}: opens each Overview tile and reads the two charts`, async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const prefix = `j09-${randomUUID()}`;
    const work = fixtures(locale, prefix);
    const theme = touch ? "DARK" : "LIGHT";
    const width = touch ? 375 : 1440;
    await database.task.createMany({
      data: [
        work.done,
        work.onTime,
        work.late,
        work.blocked,
        work.privateTask,
        work.pending,
        ...work.extraLate,
      ],
    });
    try {
      await withPersona(
        browser,
        { persona, locale, theme, width, touch },
        async (page) => {
          const summary = await openOverview(page);
          await checkLayout(page, locale, theme);
          if (touch) {
            const positions = await page
              .locator("[data-overview-tile]")
              .evaluateAll((elements) =>
                elements.map((element) =>
                  Math.round(element.getBoundingClientRect().top),
                ),
              );
            expect(positions[0]).toBe(positions[1]);
            expect(positions[2]).toBe(positions[3]);
            expect(positions[2]).toBeGreaterThan(positions[0]);
          }
          const attention = page.locator("[data-overview-attention]");
          await expect(
            attention.locator("[data-overview-attention-row]"),
          ).toHaveCount(5);
          await expect(
            attention.getByRole("link", { name: work.late.title, exact: true }),
          ).toHaveAttribute("href", `/tasks/${work.late.id}`);
          await expect(attention.getByText(work.privateTask.title)).toHaveCount(
            0,
          );
          await expect(attention.getByText(work.pending.title)).toHaveCount(0);
          await checkAxe(page);

          for (const tile of tiles) {
            const button = page
              .locator(`[data-overview-tile="${tile}"]`)
              .getByRole("button");
            const [response] = await Promise.all([
              readDashboard(page, tile),
              activate(button, touch),
            ]);
            expect(response.status()).toBe(200);
            const drillDown = overviewTileDataSchema.parse(
              await response.json(),
            );
            const dialog = page.getByRole("dialog");
            await expect(dialog).toBeVisible();
            const selected = dialog.getByRole("link", {
              name: work[tile].title,
              exact: true,
            });
            await expect(selected).toHaveAttribute(
              "href",
              `/tasks/${work[tile].id}`,
            );
            expect(drillDown.tasks.map(({ id }) => id)).not.toContain(
              work.privateTask.id,
            );
            expect(drillDown.tasks.map(({ id }) => id)).not.toContain(
              work.pending.id,
            );
            const countByTile = {
              done: summary.tiles.doneThisWeek,
              onTime: summary.tiles.onTime.completed,
              late: summary.tiles.lateNow,
              blocked: summary.tiles.blockedNow,
            };
            expect(drillDown.tasks).toHaveLength(countByTile[tile]);
            if (tile === "onTime") {
              expect(
                drillDown.tasks.find(({ id }) => id === work.onTime.id)?.onTime,
              ).toBe("LATE");
              await expect(
                dialog.getByText(work.done.title, { exact: true }),
              ).toHaveCount(0);
            }
            if (tile === "blocked") await checkAxe(page);

            if (touch)
              await dialog
                .getByRole("button", { name: copy.Ui.close, exact: true })
                .tap();
            else await page.keyboard.press("Escape");
            await expect(dialog).toHaveCount(0);
            await expect(button).toBeFocused();
          }

          for (const chartName of chartNames) {
            const charts = copy.OverviewDashboard.charts;
            const chart = page.locator(`[data-overview-chart="${chartName}"]`);
            const plot = chart.getByRole("group", {
              name:
                chartName === "completion"
                  ? charts.completionTitle
                  : charts.workloadTitle,
            });
            const table = chart.getByRole("table");
            await expect(plot).toBeVisible();
            const point = chart.locator("[data-chart-point]");
            const marks = chart.locator("[data-chart-mark]");
            if (chartName === "completion") {
              const positions = await marks.evaluateAll((elements) =>
                elements.map((element) => element.getBoundingClientRect().x),
              );
              expect(positions).toEqual(
                positions.toSorted((a, b) => (locale === "ar" ? b - a : a - b)),
              );
            }
            if (touch) {
              await marks.first().tap();
              await expect(point).toBeVisible();
              const first = await point.innerText();
              await marks.last().tap();
              await expect(point).not.toHaveText(first);
            } else {
              await marks.first().hover();
              await expect(marks.first()).toHaveAttribute(
                "data-active",
                "true",
              );
            }
            if (!touch) {
              const completion = chartName === "completion";
              const start = completion ? 0 : (await marks.count()) - 1;
              await plot.press(completion ? "Home" : "End");
              await expect(marks.nth(start)).toHaveAttribute(
                "data-active",
                "true",
              );
              await plot.press(completion ? "ArrowRight" : "ArrowUp");
              const selected = marks.nth(completion ? start + 1 : start - 1);
              await expect(selected).toHaveAttribute("data-active", "true");
              if (!completion) {
                // Scrolling or resizing can move a bar under a stationary mouse.
                await marks
                  .first()
                  .dispatchEvent("pointerover", { pointerType: "mouse" });
                await expect(selected).toHaveAttribute("data-active", "true");
                await marks.nth(1).hover();
                await expect(marks.nth(1)).toHaveAttribute(
                  "data-active",
                  "true",
                );
              }
            }
            await activate(
              chart.getByRole("button", {
                name: charts.viewTable,
                exact: true,
              }),
              touch,
            );
            await expect(table).toBeVisible();
            const dataCount =
              chartName === "completion"
                ? summary.completedByWeek.length
                : summary.workload.people.length;
            await expect(table.getByRole("row")).toHaveCount(dataCount + 1);
            await expect(table.getByRole("columnheader")).toHaveCount(2);
            await activate(
              chart.getByRole("button", {
                name: charts.viewChart,
                exact: true,
              }),
              touch,
            );
            await expect(table).toHaveCount(0);
            await expect(plot).toBeVisible();
          }

          const event = page
            .locator("[data-overview-events]")
            .getByRole("link", { name: /Gala 2026/ });
          const project = page
            .locator("[data-overview-projects]")
            .getByRole("link", { name: /Website Revamp/ });
          await expect(event).toHaveAttribute(
            "href",
            `/projects/${SEED_IDS.projects.gala}`,
          );
          await expect(project).toHaveAttribute(
            "href",
            `/projects/${SEED_IDS.projects.website}`,
          );
          const projectId = touch
            ? SEED_IDS.projects.gala
            : SEED_IDS.projects.website;
          await Promise.all([
            page.waitForURL(`/projects/${projectId}`, {
              waitUntil: "commit",
              timeout: 25_000,
            }),
            activate(touch ? event : project, touch),
          ]);
          await expect(
            page.getByRole("heading", {
              name: touch ? "Gala 2026" : "Website Revamp",
              exact: true,
            }),
          ).toBeVisible();
        },
      );
    } finally {
      await database.task.deleteMany({
        where: { id: { startsWith: `${prefix}-` } },
      });
    }
  });

  for (const theme of ["LIGHT", "DARK"] as const) {
    for (const width of [1440, 375] as const) {
      test(`${locale}: Overview snapshot at ${width} in ${theme.toLowerCase()} mode`, async ({
        browser,
      }) => {
        test.setTimeout(90_000);
        await withPersona(
          browser,
          { persona, locale, theme, width },
          async (page) => {
            const summary = await openOverview(page);
            await checkLayout(page, locale, theme);
            await expect(
              page.locator("[data-overview-attention-row]").first(),
            ).toBeVisible();
            await expect(
              page.locator(
                '[data-overview-chart="completion"] [data-chart-mark]',
              ),
            ).toHaveCount(summary.completedByWeek.length);
            await expect(
              page.locator(
                '[data-overview-chart="workload"] [data-chart-mark]',
              ),
            ).toHaveCount(summary.workload.people.length);
            await page.evaluate(async () => {
              await document.fonts.ready;
            });
            await expect(page).toHaveScreenshot(
              `overview-${locale}-${theme.toLowerCase()}-${width}.png`,
              {
                animations: "disabled",
                fullPage: true,
                maxDiffPixelRatio: 0.015,
              },
            );
          },
        );
      });
    }
  }
}

test("a member cannot open Overview or query a tile directly", async ({
  browser,
}) => {
  await withPersona(
    browser,
    { persona: "ali", locale: "en", theme: "LIGHT", width: 1440 },
    async (page) => {
      const headers = { [overviewAttentionActorHeader]: SEED_IDS.users.ali };
      const pageResponse = await page.goto("/overview");
      expect(pageResponse?.status(), "Overview page").toBe(403);
      for (const path of [dashboardPath, `${dashboardPath}?tile=onTime`]) {
        const response = await page.request.get(path, { headers });
        expect(response.status(), path).toBe(403);
        expect(await response.json()).toEqual({
          error: { code: "FORBIDDEN", messageKey: "TaskErrors.forbidden" },
        });
      }
      await expect(page.locator("[data-overview-tile]")).toHaveCount(0);
    },
  );
});
