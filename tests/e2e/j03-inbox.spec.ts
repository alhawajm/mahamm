import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import {
  PrismaClient,
  type Prisma,
  type User,
} from "../../src/generated/prisma/client";
import { inboxDtoSchema } from "../../src/lib/inbox";
import { fixedClock } from "../../src/lib/clock";
import { calendarDateToStorage } from "../../src/lib/time";
import { getInbox } from "../../src/server/services/inbox";

const origin = "http://localhost:3104";
const instant = new Date(SEED_REFERENCE_ISO);
const today = "2026-10-28";
const thursday = "2026-10-29";
const prefix = `j03-${randomUUID()}-`;
const userIds = SEED_IDS.users;
type Locale = "en" | "ar";
type Persona = "sara" | "yousif";
type Theme = "LIGHT" | "DARK";

function requireTestDatabase() {
  const connection = process.env.TEST_DATABASE_URL;
  if (connection) {
    try {
      const url = new URL(connection);
      if (
        ["postgres:", "postgresql:"].includes(url.protocol) &&
        decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
      )
        return connection;
    } catch {
      // Never disclose the fixture database connection string.
    }
  }
  throw new Error("J3 requires a dedicated PostgreSQL _test database.");
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5_000,
  }),
  log: [],
  errorFormat: "minimal",
});
const personaSelect = {
  id: true,
  locale: true,
  theme: true,
  onboardedAt: true,
  updatedAt: true,
} as const;
let originalUsers: Pick<User, keyof typeof personaSelect>[] = [];

function messages(locale: Locale) {
  return locale === "ar" ? ar : en;
}

async function signIn(request: APIRequestContext, persona: Persona) {
  try {
    const csrfResponse = await request.get("/api/auth/csrf");
    if (csrfResponse.status() !== 200) throw new Error();
    const csrf: unknown = await csrfResponse.json();
    if (
      !csrf ||
      typeof csrf !== "object" ||
      !("csrfToken" in csrf) ||
      typeof csrf.csrfToken !== "string" ||
      !csrf.csrfToken
    )
      throw new Error();
    const response = await request.post("/api/auth/callback/test-persona", {
      headers: { Origin: origin, "X-Auth-Return-Redirect": "1" },
      form: { persona, csrfToken: csrf.csrfToken, callbackUrl: origin },
      maxRedirects: 0,
    });
    if (response.status() >= 500) throw new Error();
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== "object" ||
      !("url" in result) ||
      typeof result.url !== "string"
    )
      throw new Error();
    const destination = new URL(result.url, origin);
    if (destination.origin !== origin || destination.searchParams.has("error"))
      throw new Error();
  } catch {
    throw new Error("The isolated J3 test persona could not sign in.");
  }
}

async function preferences(persona: Persona, locale: Locale, theme: Theme) {
  await database.user.update({
    where: { id: userIds[persona] },
    data: { locale, theme, onboardedAt: instant },
  });
}

function fixture(
  label: string,
  overrides: Partial<Prisma.TaskUncheckedCreateInput> = {},
) {
  return database.task.create({
    data: {
      id: `${prefix}${randomUUID()}`,
      title: `${label} request`,
      requesterId: userIds.yousif,
      creatorId: userIds.yousif,
      ownerId: userIds.sara,
      projectId: SEED_IDS.projects.gala,
      acceptance: "PENDING",
      dueDate: calendarDateToStorage(thursday),
      createdAt: instant,
      lastActivityAt: instant,
      ...overrides,
    },
    select: { id: true, title: true },
  });
}

/** Fix display dates while using authenticated data, permissions and writes. */
async function normalizeClock(route: Route, workloadCount?: number) {
  try {
    const response = await route.fetch();
    if (!response.ok()) {
      await route.fulfill({ response });
      return;
    }
    const inbox = inboxDtoSchema.parse(await response.json());
    await route.fulfill({
      response,
      json: {
        ...inbox,
        now: SEED_REFERENCE_ISO,
        today,
        defaultDueDate: thursday,
        workloadCount: workloadCount ?? inbox.workloadCount,
      },
    });
  } catch {
    // Playwright transport exceptions can include request headers and cookies.
    throw new Error("The J3 clock fixture could not load the Inbox.");
  }
}

async function openInbox(
  page: Page,
  context: BrowserContext,
  persona: Persona,
  locale: Locale,
  width: number,
  theme: Theme = "LIGHT",
  workloadCount?: number,
) {
  await preferences(persona, locale, theme);
  await signIn(context.request, persona);
  await page.setViewportSize({ width, height: width === 375 ? 844 : 1000 });
  await page.clock.setFixedTime(instant);
  await page.route("**/api/inbox", (route) =>
    normalizeClock(route, workloadCount),
  );
  const [response] = await Promise.all([
    page.waitForResponse(
      (value) => new URL(value.url()).pathname === "/api/inbox",
    ),
    page.goto("/inbox"),
  ]);
  expect(response.status()).toBe(200);
}

function card(page: Page, title: string) {
  return page.getByRole("article", { name: title, exact: true });
}

function button(within: Page | Locator, name: string) {
  return within.getByRole("button", { name, exact: true });
}

type Copy = ReturnType<typeof messages>["Inbox"];
type Action = keyof Copy["action"];

async function chooseAction(
  page: Page,
  request: Locator,
  copy: Copy,
  action: Action,
) {
  if (action === "ACCEPT" || action === "DECLINE" || action === "REPLY") {
    await button(request, copy.action[action]).click();
  } else {
    await button(request, copy.more).click();
    await page
      .getByRole("menuitem", { name: copy.action[action], exact: true })
      .click();
  }
  return page.getByRole("dialog", { name: copy.action[action], exact: true });
}

async function waitForFixtureClock(request: Locator, locale: Locale) {
  const currentMinute = new Intl.RelativeTimeFormat(`${locale}-u-nu-latn`, {
    numeric: "auto",
  }).format(0, "minute");
  await expect(
    request.locator(`time[datetime="${SEED_REFERENCE_ISO}"]`),
  ).toHaveText(currentMinute);
}

async function submit(page: Page, form: Locator, name: string, taskId: string) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (value) =>
        value.request().method() === "POST" &&
        new URL(value.url()).pathname === `/api/tasks/${taskId}/request`,
    ),
    button(form, name).click(),
  ]);
  expect(response.status()).toBe(200);
  await expect(form).toHaveCount(0);
}

async function sent(page: Page, copy: Copy) {
  const tab = page.getByRole("tab", { name: copy.sentByMe, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

test.describe("J3 Inbox", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000); // Cold compilation is outside the journey budget.
    await seedDatabase(database);
    originalUsers = await database.user.findMany({
      where: { id: { in: [userIds.sara, userIds.yousif] } },
      select: personaSelect,
    });
    const context = await browser.newContext({ baseURL: origin });
    try {
      await preferences("sara", "en", "LIGHT");
      await signIn(context.request, "sara");
      const [listStatus, actionStatus] = await Promise.all([
        context.request.get("/api/inbox"),
        context.request.post(
          `/api/tasks/${SEED_IDS.tasks.executiveRequest}/request`,
          {
            headers: { Origin: origin },
            data: {},
          },
        ),
      ])
        .then((responses) => responses.map((response) => response.status()))
        .catch(() => {
          throw new Error("Could not warm the isolated J3 routes.");
        });
      expect(listStatus).toBe(200);
      expect(actionStatus).toBe(400);
      const page = await context.newPage();
      await page.goto("/inbox");
      await expect(
        page.getByRole("tab", { name: en.Inbox.forMe, exact: true }),
      ).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // Test-owned fixtures are the only deletions. Activity remains append-only.
    await database.notification.deleteMany({
      where: { taskId: { startsWith: prefix } },
    });
    await database.task.deleteMany({ where: { id: { startsWith: prefix } } });
  });
  test.afterAll(async () => {
    try {
      for (const { id, ...data } of originalUsers)
        await database.user.update({ where: { id }, data });
    } finally {
      await database.$disconnect();
    }
  });

  for (const locale of ["en", "ar"] as const) {
    const copy = messages(locale).Inbox;
    const calendarCopy = messages(locale).Ui.date;

    test(`${locale}: deep links select and focus only a current Inbox card`, async ({
      context,
      page,
    }) => {
      const declined = await fixture("Send the updated map", {
        requesterId: userIds.sara,
        creatorId: userIds.sara,
        ownerId: userIds.yousif,
        acceptance: "DECLINED",
        declineReason: "NO_CAPACITY",
      });
      const inaccessible = await fixture(
        "Confirm the invoice for another receiver",
        {
          ownerId: userIds.huda,
        },
      );
      const privateTask = await fixture("Private review notes", {
        isPrivate: true,
        acceptance: "ACCEPTED",
        ownerId: userIds.yousif,
      });
      const arabic = locale === "ar";
      await openInbox(
        page,
        context,
        "sara",
        locale,
        arabic ? 375 : 1440,
        arabic ? "DARK" : "LIGHT",
      );
      const path = (tab: "received" | "sent", task: string) =>
        `/inbox?${new URLSearchParams({ tab, task })}`;
      const sentTab = page.getByRole("tab", { name: copy.sentByMe });
      const receivedTab = page.getByRole("tab", { name: copy.forMe });

      const declinedPath = path("sent", declined.id);
      await page.goto(declinedPath);
      await expect(sentTab).toHaveAttribute("aria-selected", "true");
      const declinedCard = card(page, declined.title);
      await expect(declinedCard.getByRole("heading")).toBeFocused();
      await expect(declinedCard).toContainText(copy.reasons.NO_CAPACITY);

      await receivedTab.press("Enter");
      await expect(receivedTab).toHaveAttribute("aria-selected", "true");
      await expect(page).toHaveURL(/\/inbox$/);

      // Open a notification while an already-mounted Inbox has older list data.
      const received = await fixture("Review the updated schedule");
      await page.evaluate(
        (href) => {
          window.history.pushState(null, "", href);
        },
        path("received", received.id),
      );
      const receivedCard = card(page, received.title);
      await expect(receivedTab).toHaveAttribute("aria-selected", "true");
      await expect(receivedCard.getByRole("heading")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(button(receivedCard, copy.action.ACCEPT)).toBeFocused();

      for (const target of [inaccessible, privateTask]) {
        await page.goto(path("received", target.id));
        await expect(receivedTab).toHaveAttribute("aria-selected", "true");
        await expect(page.getByText(copy.requestUnavailable)).toBeFocused();
        await expect(page.getByText(target.title)).toHaveCount(0);
        await expect(receivedCard).toBeVisible();
      }

      await page.goto(declinedPath);
      await expect(declinedCard.getByRole("heading")).toBeFocused();
    });

    test(`${locale}: accepts, declines, merges and asks from For me with requester-visible results`, async ({
      browser,
      context,
      page,
    }) => {
      const accepted = await fixture("Prepare the sponsor list", {
        dueDate: null,
      });
      const declined = await fixture("Update the venue map");
      const duplicate = await fixture("Draft the attendee list");
      const clarified = await fixture("Review the invite for ضيوف Q4");
      const target = await fixture("Finalize the attendee list", {
        requesterId: userIds.sara,
        creatorId: userIds.sara,
        acceptance: "ACCEPTED",
      });
      const question = "Which event date should the invitation use?";
      const answer = "Use the date shown in the event brief.";
      const note = "The venue has already supplied the final map.";
      const width = locale === "ar" ? 375 : 1440;
      await openInbox(page, context, "sara", locale, width);
      const first = page.getByRole("article").first();
      await expect(first).toContainText("Chairman sponsor briefing");
      await expect(first).toContainText(copy.fromChairman);

      const intake = card(page, accepted.title);
      await waitForFixtureClock(intake, locale);
      const acceptButton = button(intake, copy.action.ACCEPT);
      await acceptButton.focus();
      await acceptButton.press("Enter");
      const acceptForm = page.getByRole("dialog", {
        name: copy.action.ACCEPT,
        exact: true,
      });
      const date = acceptForm.getByRole("button", {
        name: new RegExp(`^${calendarCopy.label}`),
      });
      await expect(date).toContainText("29");
      await date.click();
      await button(page, calendarCopy.today).click();
      await submit(page, acceptForm, copy.confirm.ACCEPT, accepted.id);
      await expect(intake).toHaveCount(0);
      expect(
        await database.task.findUnique({
          where: { id: accepted.id },
          select: { acceptance: true, dueDate: true },
        }),
      ).toEqual({
        acceptance: "ACCEPTED",
        dueDate: calendarDateToStorage(today),
      });

      const rejectCard = card(page, declined.title);
      const declineForm = await chooseAction(page, rejectCard, copy, "DECLINE");
      await declineForm
        .getByRole("radio", { name: copy.reasons.OTHER, exact: true })
        .click();
      const explanation = declineForm.getByRole("textbox", {
        name: copy.otherReason,
        exact: true,
      });
      await expect(button(declineForm, copy.confirm.DECLINE)).toBeDisabled();
      await explanation.fill(note);
      const declineUrl = `**/api/tasks/${declined.id}/request`;
      await page.route(declineUrl, (route) => route.fulfill({ status: 503 }));
      await button(declineForm, copy.confirm.DECLINE).click();
      await expect(declineForm.getByRole("alert")).toHaveText(
        copy.couldNotSave,
      );
      await expect(explanation).toHaveValue(note);
      expect(
        await database.task.count({
          where: { id: declined.id, acceptance: "PENDING" },
        }),
      ).toBe(1);
      await page.unroute(declineUrl);
      await submit(page, declineForm, copy.confirm.DECLINE, declined.id);
      await expect(rejectCard).toHaveCount(0);

      const duplicateCard = card(page, duplicate.title);
      const mergeForm = await chooseAction(page, duplicateCard, copy, "MERGE");
      await mergeForm
        .getByRole("combobox", { name: copy.mergeTarget, exact: true })
        .click();
      await page
        .getByRole("option", { name: target.title, exact: true })
        .click();
      await submit(page, mergeForm, copy.confirm.MERGE, duplicate.id);
      await expect(duplicateCard).toHaveCount(0);
      expect(
        await database.task.count({
          where: {
            id: duplicate.id,
            duplicateOfId: target.id,
            status: "DROPPED",
          },
        }),
      ).toBe(1);
      expect(
        await database.taskHelper.count({
          where: { taskId: target.id, userId: userIds.yousif },
        }),
      ).toBe(1);

      const questionCard = card(page, clarified.title);
      const askForm = await chooseAction(page, questionCard, copy, "ASK");
      await askForm
        .getByRole("textbox", { name: copy.question, exact: true })
        .fill(question);
      await submit(page, askForm, copy.confirm.ASK, clarified.id);
      await expect(questionCard).toContainText(question);

      const requester = await browser.newContext({ baseURL: origin });
      try {
        const requesterPage = await requester.newPage();
        await openInbox(requesterPage, requester, "yousif", locale, width);
        await sent(requesterPage, copy);
        await expect(card(requesterPage, accepted.title)).toContainText(
          copy.outcome.ACCEPTED,
        );
        const declinedResult = card(requesterPage, declined.title);
        await expect(declinedResult).toContainText(copy.outcome.DECLINED);
        await expect(declinedResult).toContainText(note);
        await expect(card(requesterPage, duplicate.title)).toContainText(
          copy.outcome.MERGED,
        );
        const pendingResult = card(requesterPage, clarified.title);
        await expect(pendingResult).toContainText(copy.outcome.PENDING);
        await expect(pendingResult).toContainText(question);
        const replyForm = await chooseAction(
          requesterPage,
          pendingResult,
          copy,
          "REPLY",
        );
        await replyForm
          .getByRole("textbox", { name: copy.reply, exact: true })
          .fill(answer);
        await submit(
          requesterPage,
          replyForm,
          copy.confirm.REPLY,
          clarified.id,
        );
        await expect(pendingResult).toContainText(answer);
        await requesterPage.unrouteAll({ behavior: "ignoreErrors" });
      } finally {
        await requester.close();
      }
      await page.reload();
      await expect(questionCard).toContainText(answer);
    });

    test(`${locale}: requester can reassign, take or drop a declined request`, async ({
      context,
      page,
    }) => {
      const state = {
        acceptance: "DECLINED",
        declineReason: "NO_CAPACITY",
      } as const;
      const reassigned = await fixture("Arrange the catering", state);
      const taken = await fixture("Confirm the invoice", state);
      const dropped = await fixture("Review the first poster", state);
      await openInbox(
        page,
        context,
        "yousif",
        locale,
        locale === "ar" ? 1440 : 375,
        "DARK",
      );
      await sent(page, copy);

      const reassignCard = card(page, reassigned.title);
      const reassignment = await chooseAction(
        page,
        reassignCard,
        copy,
        "REASSIGN",
      );
      await reassignment
        .getByRole("combobox", { name: copy.reassignOwner, exact: true })
        .click();
      const newOwner = locale === "ar" ? "هدى" : "Huda";
      await page.getByRole("option", { name: newOwner, exact: true }).click();
      await submit(page, reassignment, copy.confirm.REASSIGN, reassigned.id);
      await expect(reassignCard).toContainText(copy.outcome.PENDING);
      await expect(reassignCard).toContainText(newOwner);

      const takeCard = card(page, taken.title);
      const takeForm = await chooseAction(page, takeCard, copy, "TAKE");
      await submit(page, takeForm, copy.confirm.TAKE, taken.id);
      expect(
        await database.task.count({
          where: {
            id: taken.id,
            ownerId: userIds.yousif,
            acceptance: "ACCEPTED",
          },
        }),
      ).toBe(1);

      const dropCard = card(page, dropped.title);
      const dropForm = await chooseAction(page, dropCard, copy, "DROP");
      const reason = "The event team has approved the final artwork.";
      await dropForm
        .getByRole("textbox", { name: copy.dropReason, exact: true })
        .fill(reason);
      await submit(page, dropForm, copy.confirm.DROP, dropped.id);
      await expect(dropCard).toContainText(copy.outcome.CANCELLED);
      await expect(dropCard).toContainText(reason);
    });

    for (const { theme, width, suffix } of [
      { theme: "LIGHT", width: 1440, suffix: "" },
      { theme: "DARK", width: 375, suffix: "" },
      { theme: "LIGHT", width: 375, suffix: "-phone" },
      { theme: "DARK", width: 1440, suffix: "-desktop" },
    ] as const) {
      test(`${locale}/${theme}${suffix}: Inbox is accessible and visually stable`, async ({
        context,
        page,
      }) => {
        const title =
          locale === "ar" ? "إعداد ملخص الرعاة" : "Prepare the sponsor summary";
        await fixture("snapshot", { title });
        const actor = await database.user.findUniqueOrThrow({
          where: { id: userIds.sara },
          select: { id: true, role: true, active: true },
        });
        const { workloadCount } = await getInbox(
          database,
          actor,
          fixedClock(instant),
        );
        await openInbox(
          page,
          context,
          "sara",
          locale,
          width,
          theme,
          workloadCount,
        );
        await waitForFixtureClock(card(page, title), locale);
        const html = page.locator("html");
        await expect(html).toHaveAttribute("lang", locale);
        await expect(html).toHaveAttribute(
          "dir",
          locale === "ar" ? "rtl" : "ltr",
        );
        await expect(html).toHaveAttribute("data-theme", theme.toLowerCase());
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        const violations = (await new AxeBuilder({ page }).analyze())
          .violations;
        expect(
          violations.filter(
            ({ impact }) => impact === "serious" || impact === "critical",
          ),
        ).toEqual([]);
        await expect(page).toHaveScreenshot(
          `inbox-${locale}-${theme.toLowerCase()}${suffix}.png`,
          {
            animations: "disabled",
            maxDiffPixelRatio: 0.015,
          },
        );
      });
    }
  }
});
