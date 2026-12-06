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
import type { User } from "../../src/generated/prisma/client";
import { addCalendarDays, calendarDateToStorage } from "../../src/lib/time";
import { weeklyReviewSchema } from "../../src/lib/weekly-review";
import {
  browserTaskDatabase,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("J8 weekly review");
const { mohamed } = SEED_IDS.users;
const visit = { locale: true, theme: true } as const;
const eventId = `j08-event-${randomUUID()}`;
const taskId = `j08-task-${randomUUID()}`;
const blockedId = `j08-blocked-${randomUUID()}`;
const eventName = "Community workshops · ورش المجتمع";
const taskTitle = "Confirm the venue · تأكيد مكان الفعالية";
const blockedTitle = "Venue access · الدخول إلى الموقع";
const captureTitles = {
  en: `j08-capture-en-${randomUUID()}`,
  ar: `j08-capture-ar-${randomUUID()}`,
};
const reviewViewports = {
  tv: { width: 1536, height: 864 },
  phone: { width: 375, height: 844 },
};
type ReviewVariant = {
  locale: User["locale"];
  theme: Exclude<User["theme"], "SYSTEM">;
  display: keyof typeof reviewViewports;
};
let preferences: Pick<User, keyof typeof visit> | undefined;

async function newReviewContext(
  browser: Browser,
  baseURL: string | undefined,
  { locale, theme, display }: ReviewVariant,
) {
  await database.user.update({
    where: { id: mohamed },
    data: { locale, theme },
  });
  return browser.newContext({
    baseURL,
    viewport: reviewViewports[display],
    deviceScaleFactor: display === "tv" ? 1.25 : 1,
    hasTouch: display === "phone",
    reducedMotion: "reduce",
    extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
  });
}

async function screenshotDecisionStage(
  page: Page,
  region: Locator,
  { locale, theme, display }: ReviewVariant,
) {
  const { WeeklyReview: copy } = locale === "ar" ? ar : en;
  const html = page.locator("html");
  await expect(html).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
  await expect(html).toHaveAttribute("data-theme", theme.toLowerCase());
  expect(
    await page.evaluate(() => ({
      width: window.innerWidth,
      ratio: window.devicePixelRatio,
      fits: document.documentElement.scrollWidth <= window.innerWidth,
    })),
  ).toEqual({
    width: reviewViewports[display].width,
    ratio: display === "tv" ? 1.25 : 1,
    fits: true,
  });

  const next = region.getByRole("button", { name: copy.next, exact: true });
  await next.focus();
  await next.press("Enter");
  await expect(next).toBeFocused();
  await expect(
    region.getByRole("heading", {
      name: copy.sections.decisions,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    region
      .getByRole("region", { name: copy.sections.decisions, exact: true })
      .getByRole("button", { name: copy.decide, exact: true })
      .first(),
  ).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  // The development portal can surface server warnings outside the app.
  const developmentOverlay = await page.addStyleTag({
    content: "nextjs-portal { visibility: hidden !important; }",
  });
  try {
    await expect(page).toHaveScreenshot(
      `weekly-review-${locale}-${theme.toLowerCase()}-${display}.png`,
      {
        animations: "disabled",
        scale: "css",
        maxDiffPixelRatio: 0.015,
      },
    );
  } finally {
    await developmentOverlay.evaluate((style) => {
      style.parentNode?.removeChild(style);
    });
  }
  return next;
}

test.beforeAll(async () => {
  await seedDatabase(database);
  preferences = await database.user.findUniqueOrThrow({
    where: { id: mohamed },
    select: visit,
  });
  await database.project.create({
    data: {
      id: eventId,
      name: eventName,
      ownerId: mohamed,
      type: "EVENT",
      eventDate: calendarDateToStorage("2026-11-12"),
    },
  });
  await database.task.create({
    data: {
      id: taskId,
      title: taskTitle,
      projectId: eventId,
      ownerId: mohamed,
      creatorId: mohamed,
      requesterId: mohamed,
      dueDate: calendarDateToStorage("2026-10-22"),
      status: "DONE",
      completedAt: new Date("2026-10-22T09:00:00Z"),
    },
  });
  await database.task.create({
    data: {
      id: blockedId,
      title: blockedTitle,
      ownerId: mohamed,
      creatorId: mohamed,
      requesterId: mohamed,
      dueDate: calendarDateToStorage("2026-10-28"),
      isBlocked: true,
      blockedReason: "The venue has not shared access details.",
      blockedSince: new Date("2026-10-28T07:00:00Z"),
    },
  });
});

test.afterAll(async () => {
  try {
    if (preferences)
      await database.user.update({ where: { id: mohamed }, data: preferences });
    await database.task.deleteMany({
      where: {
        OR: [
          { id: { in: [taskId, blockedId] } },
          { title: { in: Object.values(captureTitles) } },
        ],
      },
    });
    await database.project.deleteMany({ where: { id: eventId } });
  } finally {
    await database.$disconnect();
  }
});

for (const { locale, theme, display } of [
  { locale: "en", theme: "LIGHT", display: "tv" },
  { locale: "ar", theme: "DARK", display: "tv" },
  { locale: "en", theme: "DARK", display: "phone" },
  { locale: "ar", theme: "LIGHT", display: "phone" },
] as const) {
  test(`${locale}: presentation navigation in ${theme.toLowerCase()} on ${display}`, async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(150_000);
    const messages = locale === "ar" ? ar : en;
    const copy = messages.WeeklyReview;
    const tv = display === "tv";
    const context = await newReviewContext(browser, baseURL, {
      locale,
      theme,
      display,
    });
    try {
      await signInTaskPersona(context.request, "mohamed");
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEED_REFERENCE_ISO));
      await page.goto("/review");
      const region = page.getByRole("region", {
        name: copy.title,
        exact: true,
      });
      const captureInput = page.locator("#capture-input-desktop");
      const undo = page.getByRole("button", {
        name: messages.Capture.undo,
        exact: true,
      });
      const detailLinks = region.locator(
        'a[href^="/tasks/"], a[href^="/projects/"]',
      );
      await expect(region.getByRole("link", { name: taskTitle })).toBeVisible();
      if (tv) {
        const allowCapture = Promise.withResolvers<void>();
        await page.route("**/api/tasks", async (route) => {
          if (route.request().method() === "POST") await allowCapture.promise;
          await route.continue();
        });
        try {
          await captureInput.fill(captureTitles[locale]);
          await page.locator("#capture-add-desktop").click();
          await expect(undo).toBeVisible();
          // Keep the ordinary Undo timer from expiring while Next.js opens the route.
          await undo.hover();
          await Promise.all([
            page.waitForURL(/\/review\/present$/u, {
              waitUntil: "commit",
              timeout: 45_000,
            }),
            region.getByRole("link", { name: copy.present }).press("Enter"),
          ]);
          await expect(page.getByRole("main")).toHaveAttribute(
            "data-presentation",
            "true",
          );
          await expect(page.getByRole("banner")).toHaveCount(0);
          await expect(captureInput).toHaveCount(0);
          await expect(undo).toHaveCount(0);

          const saved = page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === "/api/tasks" &&
              response.request().method() === "POST",
          );
          const contextRefreshed = page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === "/api/capture/context" &&
              response.ok(),
          );
          allowCapture.resolve();
          expect((await saved).status()).toBe(201);
          await contextRefreshed;
          await expect(undo).toHaveCount(0);
          await expect(
            page.getByText(messages.Capture.added, { exact: true }),
          ).toHaveCount(0);
        } finally {
          allowCapture.resolve();
        }
      }
      await expect(
        region.getByRole("heading", { name: copy.sections.done, exact: true }),
      ).toBeVisible();
      await expect(region.getByText(taskTitle, { exact: true })).toBeVisible();
      if (tv) await expect(detailLinks).toHaveCount(0);
      const next = await screenshotDecisionStage(page, region, {
        locale,
        theme,
        display,
      });

      const advance = locale === "ar" ? "ArrowLeft" : "ArrowRight";
      const retreat = locale === "ar" ? "ArrowRight" : "ArrowLeft";
      if (tv) {
        await next.press(advance);
      } else {
        const panel = region.getByRole("region", {
          name: copy.sections.decisions,
        });
        const stageHeading = panel.getByRole("heading", { level: 2 });
        await expect(stageHeading).toBeInViewport();
        const bounds = await stageHeading.boundingBox();
        if (!bounds) throw new Error("The decisions heading must be visible.");
        const cdp = await context.newCDPSession(page);
        try {
          const start = {
            x: bounds.x + bounds.width * 0.5,
            y: bounds.y + bounds.height * 0.5,
          };
          const distance = locale === "ar" ? 98 : -98;
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [start],
          });
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [{ x: start.x + distance, y: start.y }],
          });
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchEnd",
            touchPoints: [],
          });
        } finally {
          await cdp.detach();
        }
      }
      await expect(
        region.getByRole("heading", {
          name: copy.sections.blocked,
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        region.getByText(blockedTitle, { exact: true }),
      ).toBeVisible();
      if (tv) await expect(detailLinks).toHaveCount(0);
      else
        await expect(
          region.getByRole("link", { name: blockedTitle }),
        ).toBeVisible();
      await next.press(advance);
      await expect(region.getByText(eventName, { exact: true })).toBeVisible();
      await expect(
        region.getByRole("heading", { name: copy.dueThisWeek }),
      ).toBeVisible();
      await expect(
        region.getByText(blockedTitle, { exact: true }),
      ).toBeVisible();
      if (tv) await expect(detailLinks).toHaveCount(0);
      else
        await expect(
          region.getByRole("link", { name: eventName }),
        ).toBeVisible();
      await expect(region.getByRole("progressbar")).toHaveAttribute(
        "aria-valuenow",
        "100",
      );
      await next.press(advance);
      await expect(
        region.getByRole("heading", {
          name: copy.sections.loadCheck,
          exact: true,
        }),
      ).toBeVisible();
      await expect(next).toHaveAttribute("aria-disabled", "true");
      await next.press(retreat);
      await expect(
        region.getByRole("heading", {
          name: copy.sections.comingUp,
          exact: true,
        }),
      ).toBeVisible();

      const accessibility = await new AxeBuilder({ page }).analyze();
      expect(
        accessibility.violations.filter(
          ({ impact }) => impact === "serious" || impact === "critical",
        ),
      ).toEqual([]);
      if (tv) {
        await region
          .getByRole("link", { name: copy.exitPresentation })
          .press("Enter");
        await expect(page).toHaveURL(/\/review$/u);
        await expect(page.getByRole("banner")).toBeVisible();
        await expect(captureInput).toHaveValue("");
        await expect(undo).toHaveCount(0);
        await expect(
          region.getByRole("link", { name: taskTitle }),
        ).toBeVisible();
        await page.goto("/");
        const homeReview = page.locator('main a[href="/review"]');
        await expect(homeReview).toBeVisible();
        await expect(homeReview).toHaveAccessibleName(messages.Shell.review);
        await context.setExtraHTTPHeaders({
          "x-mahamm-test-now": "2026-10-31T21:00:00Z",
        });
        await page.goto("/");
        await expect(homeReview).toBeVisible();
        await expect(homeReview).toHaveAccessibleName(
          messages.Shell.reviewToday,
        );
      }
    } finally {
      await context.close();
    }
  });
}

for (const variant of [
  { locale: "en", theme: "DARK", display: "tv" },
  { locale: "ar", theme: "LIGHT", display: "tv" },
  { locale: "en", theme: "LIGHT", display: "phone" },
  { locale: "ar", theme: "DARK", display: "phone" },
] as const satisfies readonly ReviewVariant[]) {
  const { locale, theme, display } = variant;
  test(`${locale}: presentation snapshot in ${theme.toLowerCase()} on ${display}`, async ({
    browser,
    baseURL,
  }) => {
    const context = await newReviewContext(browser, baseURL, variant);
    try {
      await signInTaskPersona(context.request, "mohamed");
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(SEED_REFERENCE_ISO));
      const response = await page.goto(
        display === "tv" ? "/review/present" : "/review",
      );
      expect(response?.status()).toBe(200);
      const { WeeklyReview: copy } = locale === "ar" ? ar : en;
      const region = page.getByRole("region", {
        name: copy.title,
        exact: true,
      });
      await expect(region.getByText(taskTitle, { exact: true })).toBeVisible();
      await screenshotDecisionStage(page, region, variant);
    } finally {
      await context.close();
    }
  });
}

test("refreshes on reconnect and every five minutes without losing the section", async ({
  browser,
  baseURL,
}) => {
  const copy = en.WeeklyReview;
  await database.user.update({
    where: { id: mohamed },
    data: { locale: "en" },
  });
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
  });
  const reviewId = `j08-review-${randomUUID()}`;
  const reconnected = "2026-10-28T07:01:00.000Z";
  const refreshed = "2026-10-28T07:06:00.000Z";
  const staleReadStarted = Promise.withResolvers<void>();
  const releaseStaleRead = Promise.withResolvers<void>();
  try {
    await signInTaskPersona(context.request, "mohamed");
    const page = await context.newPage();
    await page.clock.install({ time: new Date(SEED_REFERENCE_ISO) });
    const initialRead = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/review",
    );
    await page.goto("/review/present");
    expect((await initialRead).status()).toBe(200);
    const region = page.getByRole("region", { name: copy.title, exact: true });
    const next = region.getByRole("button", { name: copy.next, exact: true });
    for (let i = 0; i < 3; i++) await next.press("Enter");
    const comingUp = region.getByRole("heading", {
      name: copy.sections.comingUp,
      exact: true,
    });
    const updateTime = (instant: string) =>
      region.locator(`time[datetime="${instant}"]`);
    await expect(comingUp).toBeVisible();
    await expect(updateTime(SEED_REFERENCE_ISO)).toBeVisible();

    await page.route("**/api/review", async (route) => {
      if (
        (await route.request().headerValue("x-mahamm-test-now")) !==
        SEED_REFERENCE_ISO
      ) {
        await route.continue();
        return;
      }
      staleReadStarted.resolve();
      await releaseStaleRead.promise;
      // The reconnect fetch may already have aborted this request.
      await route.abort().catch(() => undefined);
    });
    await page.clock.fastForward(5 * 60_000);
    await staleReadStarted.promise;
    await context.setOffline(true);
    const offline = page.getByText(copy.offline, { exact: true });
    await expect(offline).toBeVisible();
    await context.setExtraHTTPHeaders({ "x-mahamm-test-now": reconnected });
    const freshAfterReconnect = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/review" &&
        response.request().headers()["x-mahamm-test-now"] === reconnected,
    );
    await context.setOffline(false);
    expect((await freshAfterReconnect).status()).toBe(200);
    releaseStaleRead.resolve();
    await expect(offline).toHaveCount(0);
    await expect(updateTime(reconnected)).toBeVisible();
    await expect(comingUp).toBeVisible();
    await expect(next).toBeFocused();

    await database.weeklyReview.create({
      data: {
        id: reviewId,
        weekStart: calendarDateToStorage("2026-10-25"),
        facilitatorId: mohamed,
        startedAt: new Date(SEED_REFERENCE_ISO),
        completedAt: new Date(reconnected),
      },
    });
    await context.setExtraHTTPHeaders({ "x-mahamm-test-now": refreshed });
    await page.clock.fastForward(5 * 60_000);
    await expect(updateTime(refreshed)).toBeVisible();
    await expect(comingUp).toBeVisible();
    await expect(next).toBeFocused();
    await next.press("Enter");
    await expect(region.locator('time[datetime="2026-10-28"]')).toHaveText(
      copy.reviewCompleted.replace("{date}", "Oct 28, 2026"),
    );
  } finally {
    releaseStaleRead.resolve();
    try {
      await context.close();
    } finally {
      await database.weeklyReview.deleteMany({ where: { id: reviewId } });
    }
  }
});

test("a transient refresh preserves the review and revoked access clears it", async ({
  browser,
  baseURL,
}) => {
  const copy = en.WeeklyReview;
  const { active } = await database.user.findUniqueOrThrow({
    where: { id: mohamed },
    select: { active: true },
  });
  await database.user.update({
    where: { id: mohamed },
    data: { locale: "en" },
  });
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
  });
  try {
    await signInTaskPersona(context.request, "mohamed");
    const page = await context.newPage();
    await page.clock.install({ time: new Date(SEED_REFERENCE_ISO) });
    let transientFailure = false;
    await page.route("**/api/review", (route) =>
      transientFailure ? route.fulfill({ status: 503 }) : route.continue(),
    );
    const firstRead = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/review",
    );
    await page.goto("/review/present");
    expect((await firstRead).status()).toBe(200);

    const region = page.getByRole("region", { name: copy.title, exact: true });
    const next = region.getByRole("button", { name: copy.next, exact: true });
    for (let i = 0; i < 3; i++) await next.press("Enter");
    const comingUp = region.getByRole("heading", {
      name: copy.sections.comingUp,
      exact: true,
    });
    const event = region.getByText(eventName, { exact: true });
    await expect(comingUp).toBeVisible();
    await expect(event).toBeVisible();

    transientFailure = true;
    await page.clock.fastForward(5 * 60_000);
    await expect(
      region.getByText(copy.refreshUnavailable, { exact: true }),
    ).toBeVisible();
    await expect(comingUp).toBeVisible();
    await expect(event).toBeVisible();
    await expect(next).toBeFocused();

    transientFailure = false;
    const retry = region.getByRole("button", { name: copy.retry, exact: true });
    await retry.press("Enter");
    await expect(retry).toHaveCount(0);
    await expect(
      region.getByRole("link", { name: copy.exitPresentation }),
    ).toBeFocused();
    await expect(event).toBeVisible();

    transientFailure = true;
    await page.clock.fastForward(5 * 60_000);
    const refreshError = region.getByText(copy.refreshUnavailable, {
      exact: true,
    });
    await expect(refreshError).toBeVisible();
    await retry.focus();
    await expect(retry).toBeFocused();
    transientFailure = false;
    await page.clock.fastForward(5 * 60_000);
    await expect(refreshError).toHaveCount(0);
    await expect(
      region.getByRole("link", { name: copy.exitPresentation }),
    ).toBeFocused();
    await expect(comingUp).toBeVisible();

    await database.user.update({
      where: { id: mohamed },
      data: { active: false },
    });
    await page.clock.fastForward(5 * 60_000);
    await expect(
      region.getByText(en.TaskErrors.unauthenticated, { exact: true }),
    ).toBeVisible();
    await expect(event).toHaveCount(0);
    await expect(region.getByText(blockedTitle, { exact: true })).toHaveCount(
      0,
    );
    await expect(
      region.locator(`time[datetime="${SEED_REFERENCE_ISO}"]`),
    ).toHaveCount(0);
    await expect(comingUp).toBeVisible();
  } finally {
    try {
      await context.close();
    } finally {
      await database.user.update({ where: { id: mohamed }, data: { active } });
    }
  }
});

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: the team can make and save decisions from the presentation`, async ({
    browser,
    baseURL,
  }, testInfo) => {
    const messages = locale === "ar" ? ar : en;
    const copy = messages.WeeklyReview;
    const { ali, sara } = SEED_IDS.users;
    const weekStart = locale === "en" ? "2026-11-08" : "2026-11-15";
    const today = addCalendarDays(weekStart, 3);
    const yesterday = addCalendarDays(today, -1);
    const tomorrow = addCalendarDays(today, 1);
    const now = `${today}T07:00:00.000Z`;
    const day = calendarDateToStorage(weekStart);
    const dueDate = calendarDateToStorage(tomorrow);
    const fixture = [
      {
        title: "Check the venue layout · مراجعة توزيع القاعة",
        id: randomUUID(),
        dueDate: calendarDateToStorage(yesterday),
      },
      {
        title: "Confirm the catering · تأكيد الضيافة",
        id: randomUUID(),
        dueDate,
        rolloverCount: 1,
      },
      {
        title: "Print the old signs · طباعة اللافتات القديمة",
        id: randomUUID(),
        dueDate: calendarDateToStorage(yesterday),
      },
      {
        title: "Get the phone list · الحصول على قائمة الأرقام",
        id: randomUUID(),
        dueDate,
        isBlocked: true,
        blockedSince: new Date(now),
        blockedReason: "Waiting for the final contacts.",
      },
    ];
    const [reschedule, handover, drop, blocked] = fixture;
    const ids = fixture.map(({ id }) => id);
    const context = await browser.newContext({
      baseURL,
      viewport:
        locale === "en"
          ? { width: 1440, height: 900 }
          : { width: 375, height: 844 },
      hasTouch: locale === "ar",
      extraHTTPHeaders: { "x-mahamm-test-now": now },
    });
    try {
      await database.user.update({
        where: { id: mohamed },
        data: { locale, theme: locale === "en" ? "LIGHT" : "DARK" },
      });
      await database.task.createMany({
        data: fixture.map((task) => ({
          ...task,
          creatorId: mohamed,
          requesterId: mohamed,
          ownerId: mohamed,
          acceptance: "ACCEPTED",
        })),
      });
      await signInTaskPersona(context.request, "mohamed");
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const isReview = (response: { url(): string }) =>
        new URL(response.url()).pathname === "/api/review";
      const initialRead = page.waitForResponse(
        (response) =>
          isReview(response) && response.request().method() === "GET",
        { timeout: 30_000 },
      );
      await page.goto("/review/present");
      const projection = await initialRead;
      expect(projection.status()).toBe(200);
      const snapshot = weeklyReviewSchema.parse(await projection.json());
      expect(snapshot.presenting).toBe(true);
      expect(snapshot.load).toEqual({
        total: snapshot.dueThisWeek.length,
        people: [],
      });

      const region = page.getByRole("region", {
        name: copy.title,
        exact: true,
      });
      const next = region.getByRole("button", { name: copy.next, exact: true });
      const dialog = page.getByRole("dialog");
      const row = (title: string) =>
        region.getByRole("listitem").filter({ hasText: title });
      const heading = (name: string) =>
        region.getByRole("heading", { name, exact: true });

      async function openDecision(
        title: string,
        action: "NEW_DATE" | "HAND_OVER" | "DROP",
      ) {
        await row(title)
          .getByRole("button", { name: copy.decide, exact: true })
          .click();
        await dialog
          .getByRole("button", { name: copy.actions[action], exact: true })
          .click();
      }

      async function pickPerson(id: string) {
        const person = await database.user.findUniqueOrThrow({
          where: { id },
          select: { nameEn: true, nameAr: true },
        });
        const name = (locale === "ar" && person.nameAr) || person.nameEn;
        await dialog.getByRole("combobox", { name: copy.choosePerson }).click();
        await page.getByRole("option", { name, exact: true }).click();
      }

      async function saveDecision() {
        const response = page.waitForResponse(
          (response) =>
            isReview(response) && response.request().method() === "POST",
        );
        await dialog
          .getByRole("button", { name: copy.saveDecision, exact: true })
          .click();
        expect((await response).status()).toBe(200);
        await expect(dialog).toHaveCount(0);
      }

      await next.press(locale === "ar" ? "ArrowLeft" : "ArrowRight");
      await expect(heading(copy.sections.decisions)).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("decisions.png") });

      await openDecision(reschedule.title, "NEW_DATE");
      await dialog
        .getByRole("button", {
          name: `${copy.actions.NEW_DATE} ${messages.Ui.date.pick}`,
          exact: true,
        })
        .click();
      await page
        .getByRole("button", { name: messages.Ui.date.tomorrow, exact: true })
        .click();
      await saveDecision();
      await expect(row(reschedule.title)).toHaveCount(0);
      await expect(heading(copy.sections.decisions)).toBeFocused();
      expect(
        await database.task.findUniqueOrThrow({
          where: { id: reschedule.id },
          select: { dueDate: true },
        }),
      ).toEqual({ dueDate });

      await openDecision(handover.title, "HAND_OVER");
      await pickPerson(ali);
      await saveDecision();
      expect(
        await database.task.findUniqueOrThrow({
          where: { id: handover.id },
          select: { ownerId: true, acceptance: true },
        }),
      ).toEqual({ ownerId: ali, acceptance: "ACCEPTED" });

      await openDecision(drop.title, "DROP");
      const reason = "A newer sign is ready. · اللافتة الجديدة جاهزة.";
      await dialog.getByRole("textbox", { name: copy.dropReason }).fill(reason);
      await saveDecision();
      await expect(row(drop.title)).toHaveCount(0);
      await expect(heading(copy.sections.decisions)).toBeFocused();
      expect(
        await database.task.findUniqueOrThrow({
          where: { id: drop.id },
          select: { status: true, dropReason: true },
        }),
      ).toEqual({ status: "DROPPED", dropReason: reason });

      await next.press("Enter");
      await expect(heading(copy.sections.blocked)).toBeVisible();
      await row(blocked.title)
        .getByRole("button", { name: copy.actions.ADD_HELPER, exact: true })
        .click();
      await pickPerson(sara);
      await saveDecision();
      expect(
        await database.taskHelper.findUnique({
          where: { taskId_userId: { taskId: blocked.id, userId: sara } },
        }),
      ).toEqual({ taskId: blocked.id, userId: sara });
      expect(
        await database.task.findUniqueOrThrow({
          where: { id: blocked.id },
          select: { ownerId: true, isBlocked: true, blockedReason: true },
        }),
      ).toEqual({
        ownerId: mohamed,
        isBlocked: true,
        blockedReason: blocked.blockedReason,
      });
      expect(
        await database.activity.count({
          where: { taskId: { in: ids }, type: "DECIDED_IN_REVIEW" },
        }),
      ).toBe(4);

      await next.press("Enter");
      await expect(heading(copy.sections.comingUp)).toBeVisible();
      await next.press("Enter");
      const load = region.getByRole("region", {
        name: copy.sections.loadCheck,
        exact: true,
      });
      await expect(load).toBeVisible();
      await expect(
        load.getByRole("list", { name: copy.personalLoad }),
      ).toHaveCount(0);
      const finished = page.waitForResponse(
        (response) =>
          isReview(response) && response.request().method() === "POST",
      );
      await load
        .getByRole("button", { name: copy.finish, exact: true })
        .click();
      expect((await finished).status()).toBe(200);
      await expect(load.locator(`time[datetime="${today}"]`)).toBeVisible();
      expect(
        await database.weeklyReview.findUniqueOrThrow({
          where: { weekStart: day },
          select: { facilitatorId: true, completedAt: true },
        }),
      ).toEqual({ facilitatorId: mohamed, completedAt: new Date(now) });

      const reread = page.waitForResponse(
        (response) =>
          isReview(response) && response.request().method() === "GET",
      );
      await page.reload();
      expect((await reread).status()).toBe(200);
      for (let i = 0; i < 4; i++) await next.press("Enter");
      await expect(load.locator(`time[datetime="${today}"]`)).toBeVisible();
    } finally {
      try {
        await context.close();
      } finally {
        await database.$transaction([
          database.notification.deleteMany({ where: { taskId: { in: ids } } }),
          database.task.deleteMany({ where: { id: { in: ids } } }),
          database.weeklyReview.deleteMany({
            where: {
              weekStart: day,
              facilitatorId: mohamed,
              completedAt: new Date(now),
            },
          }),
        ]);
      }
    }
  });
}
