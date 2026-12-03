import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createTranslator } from "next-intl";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import {
  SEED_IDS,
  SEED_TEMPLATE,
  SEED_TEMPLATE_ITEMS,
} from "../../prisma/seed-data";
import { eventPlanCreateResultSchema } from "../../src/lib/event-plan";
import {
  eventRequestBatchHref,
  eventRequestBatchNotificationType,
} from "../../src/lib/notification-summary";
import { notificationFeedSchema } from "../../src/lib/notifications";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("J10 event template");
const prefix = `J10 gala ${randomUUID().slice(0, 8)}`;
const authorId = SEED_IDS.users.layla;
const colleagueId = SEED_IDS.users.yousif;
const now = "2026-10-28T07:00:00.000Z";
const date = "2026-12-15";
const venueDate = "2026-10-20";
const followUpDate = "2026-12-17";

function standardStep(title: string) {
  const item = SEED_TEMPLATE_ITEMS.find((row) => row.title === title);
  if (!item) throw new Error(`The Standard event fixture is missing ${title}.`);
  return item;
}

const venue = standardStep("Shortlist and book venue");
const followUp = standardStep("Thank-you messages and photo sharing");
const wrapUp = standardStep("Event wrap-up: results and lessons");

function activate(control: Locator, phone: boolean) {
  return phone ? control.tap() : control.press("Enter");
}

async function choose(page: Page, id: string, label: string, phone: boolean) {
  await activate(page.locator(`#${id}`), phone);
  await activate(page.getByRole("option", { name: label, exact: true }), phone);
}

test.beforeAll(async () => {
  await seedDatabase(database);
});

test.afterEach(async () => {
  const projects = await database.project.findMany({
    where: { name: { startsWith: prefix } },
    select: { id: true },
  });
  const projectIds = projects.map(({ id }) => id);
  const tasks = await database.task.findMany({
    where: { projectId: { in: projectIds } },
    select: { id: true, eventRequestBatchId: true },
  });
  const batchIds = tasks.flatMap(({ eventRequestBatchId }) =>
    eventRequestBatchId ? [eventRequestBatchId] : [],
  );
  await database.$transaction([
    database.notification.deleteMany({
      where: {
        OR: [
          { eventRequestBatchId: { in: batchIds } },
          { taskId: { in: tasks.map(({ id }) => id) } },
          { projectId: { in: projectIds } },
        ],
      },
    }),
    database.task.deleteMany({ where: { projectId: { in: projectIds } } }),
    database.eventRequestBatch.deleteMany({ where: { id: { in: batchIds } } }),
    database.eventPlanReceipt.deleteMany({
      where: { projectId: { in: projectIds } },
    }),
    database.project.deleteMany({ where: { id: { in: projectIds } } }),
  ]);
});

test.afterAll(async () => {
  await database.$disconnect();
});

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: reviews a dated event plan, sends one batch notice and assigns saved steps`, async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const phone = locale === "ar";
    const copy = phone ? ar : en;
    const t = createTranslator({ locale, messages: copy.Projects });
    const name = `${prefix} ${locale}`;
    const projectProgress = (total: number) =>
      t("progress", { done: 0, total });
    const browserOptions = {
      baseURL: fixtureOrigin,
      extraHTTPHeaders: { "x-mahamm-test-now": now },
      viewport: phone
        ? { width: 375, height: 844 }
        : { width: 1440, height: 1000 },
      hasTouch: phone,
      isMobile: phone,
      reducedMotion: "reduce" as const,
    };
    const author = await browser.newContext(browserOptions);
    const coworker = await browser.newContext(browserOptions);
    const people = await database.user.findMany({
      where: { id: { in: [authorId, colleagueId] } },
      select: {
        id: true,
        nameEn: true,
        nameAr: true,
        locale: true,
        theme: true,
        projectView: true,
        updatedAt: true,
      },
    });
    const personName = (id: string) => {
      const person = people.find((row) => row.id === id);
      if (!person) throw new Error("The event fixture persona is missing.");
      return (phone && person.nameAr) || person.nameEn;
    };
    try {
      await database.user.updateMany({
        where: { id: { in: [authorId, colleagueId] } },
        data: { locale, theme: phone ? "DARK" : "LIGHT", projectView: "LIST" },
      });
      await signInTaskPersona(author.request, "layla");
      const page = await author.newPage();
      const captureReady = page.waitForResponse(
        (response) =>
          response.ok() &&
          new URL(response.url()).pathname === "/api/capture/context",
        { timeout: 60_000 },
      );
      await page.goto("/projects", {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      await captureReady;
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        phone ? "rtl" : "ltr",
      );
      await activate(
        page.getByRole("button", {
          name: copy.Projects.newProject,
          exact: true,
        }),
        phone,
      );
      const form = page.getByRole("dialog", {
        name: copy.Projects.createTitle,
      });
      await expect(form.locator("#project-name")).toBeFocused();
      await form
        .getByLabel(copy.Projects.fields.name, { exact: true })
        .fill(name);
      await activate(form.locator("#project-details-toggle summary"), phone);
      await choose(page, "project-type", copy.Projects.types.EVENT, phone);
      await form.locator("#project-event-date").fill(date);
      await choose(
        page,
        "project-event-template",
        phone ? SEED_TEMPLATE.nameAr : SEED_TEMPLATE.nameEn,
        phone,
      );

      const preview = form.locator("[data-event-template-preview]");
      const projected = (id: string) =>
        preview.locator(`[data-event-template-row="${id}"]`);
      await expect(projected(venue.id).locator("time")).toHaveAttribute(
        "datetime",
        venueDate,
      );
      // December 18 is a Friday, so the three-days-after step is due Thursday.
      await expect(projected(followUp.id).locator("time")).toHaveAttribute(
        "datetime",
        followUpDate,
      );
      await expect(
        form.locator(`#event-template-owner-${followUp.id}`),
      ).toHaveCount(0);
      await expect(form.locator("#project-form-save")).toBeInViewport({
        ratio: 1,
      });
      const audit = await new AxeBuilder({ page })
        .include("[data-event-template-preview]")
        .analyze();
      expect(audit.violations).toEqual([]);

      await activate(
        preview.getByRole("button", { name: copy.EventPlan.chooseOwners }),
        phone,
      );
      await choose(
        page,
        `event-template-owner-${followUp.id}`,
        personName(colleagueId),
        phone,
      );
      await choose(
        page,
        `event-template-owner-${wrapUp.id}`,
        personName(colleagueId),
        phone,
      );
      await expect(form.locator("#project-form-save")).toBeInViewport({
        ratio: 1,
      });
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/projects/event-plan",
        { timeout: 60_000 },
      );
      await activate(form.locator("#project-form-save"), phone);
      const response = await saved;
      expect(response.status()).toBe(201);
      const plan = eventPlanCreateResultSchema.parse(await response.json());
      expect(plan).toMatchObject({
        requested: 2,
        unassigned: SEED_TEMPLATE_ITEMS.length - 2,
        project: { name, eventDate: date },
      });
      const projectPath = `/projects/${plan.project.id}`;
      const work = page.locator("#project-tasks");
      const progress = page.locator("#project-progress");
      await page.waitForURL(`${fixtureOrigin}${projectPath}`, {
        timeout: 60_000,
      });
      await expect(page.locator("[data-event-countdown]")).toHaveAttribute(
        "data-event-countdown",
        "48",
      );
      await expect(progress).toContainText(projectProgress(0));
      await expect(work.locator("[data-event-timeline]")).toHaveCount(0);

      const pending = await database.task.findMany({
        where: { projectId: plan.project.id, ownerId: colleagueId },
        select: {
          id: true,
          templateItemId: true,
          dueDate: true,
          acceptance: true,
          eventRequestBatchId: true,
        },
      });
      expect(pending).toHaveLength(2);
      const first = pending.find(
        ({ templateItemId }) => templateItemId === followUp.id,
      );
      if (!first?.eventRequestBatchId)
        throw new Error("The assignment batch is missing.");
      expect(first).toMatchObject({
        acceptance: "PENDING",
        dueDate: calendarDateToStorage(followUpDate),
      });
      expect(
        pending.every(
          (row) =>
            row.acceptance === "PENDING" &&
            row.eventRequestBatchId === first.eventRequestBatchId,
        ),
      ).toBe(true);
      expect(
        await database.notification.count({
          where: {
            eventRequestBatchId: first.eventRequestBatchId,
            userId: colleagueId,
            type: eventRequestBatchNotificationType,
          },
        }),
      ).toBe(1);

      await signInTaskPersona(coworker.request, "yousif");
      const inbox = await coworker.newPage();
      const badgeReady = inbox.waitForResponse(
        (candidate) =>
          new URL(candidate.url()).pathname === "/api/notifications/unread",
        { timeout: 60_000 },
      );
      await inbox.goto(projectPath, {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      expect((await badgeReady).ok()).toBe(true);
      const feedReady = inbox.waitForResponse(
        (candidate) =>
          new URL(candidate.url()).pathname === "/api/notifications",
        { timeout: 60_000 },
      );
      await activate(inbox.locator("[data-notifications-trigger]"), phone);
      const feedResponse = await feedReady;
      expect(feedResponse.ok()).toBe(true);
      const feed = notificationFeedSchema.parse(await feedResponse.json());
      expect(
        [...feed.groups.today, ...feed.groups.earlier].filter(
          ({ kind }) => kind === "eventRequestBatch",
        ),
      ).toHaveLength(1);
      const tray = inbox.getByRole("dialog", {
        name: copy.Notifications.title,
      });
      const notice = tray.locator(
        '[data-notification-kind="eventRequestBatch"]',
      );
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText(copy.Notifications.eventRequestBatch);
      await expect(notice).toHaveAttribute("href", eventRequestBatchHref);
      await Promise.all([
        inbox.waitForURL(`${fixtureOrigin}${eventRequestBatchHref}`, {
          timeout: 60_000,
        }),
        activate(notice, phone),
      ]);
      await expect(
        inbox.getByRole("tab", { name: copy.Inbox.forMe }),
      ).toHaveAttribute("aria-selected", "true");
      const firstRequest = inbox
        .getByRole("article")
        .filter({ hasText: followUp.title });
      const otherRequest = inbox
        .getByRole("article")
        .filter({ hasText: wrapUp.title });
      await expect(otherRequest).toBeVisible();
      await activate(
        firstRequest.getByRole("button", {
          name: copy.Inbox.action.ACCEPT,
          exact: true,
        }),
        phone,
      );
      const accept = inbox.getByRole("dialog", {
        name: copy.Inbox.action.ACCEPT,
        exact: true,
      });
      await activate(
        accept.getByRole("button", {
          name: copy.Inbox.confirm.ACCEPT,
          exact: true,
        }),
        phone,
      );
      await expect(firstRequest).toHaveCount(0);
      await expect(otherRequest).toBeVisible();
      await expect
        .poll(() =>
          database.task.findUnique({
            where: { id: first.id },
            select: { acceptance: true, dueDate: true },
          }),
        )
        .toEqual({
          acceptance: "ACCEPTED",
          dueDate: calendarDateToStorage(followUpDate),
        });

      await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
      const timeline = work.locator("[data-event-timeline]");
      await expect(timeline.getByRole("link")).toHaveCount(1);
      await expect(work.locator('[data-event-week="1"]')).toContainText(
        followUp.title,
      );
      await expect(
        work.getByRole("link", { name: wrapUp.title, exact: true }),
      ).toHaveCount(0);
      await expect(progress).toContainText(projectProgress(1));

      const drafts = page.getByRole("region", {
        name: copy.EventPlan.drafts,
        exact: true,
      });
      await activate(
        drafts.getByRole("button", { name: new RegExp(copy.EventPlan.drafts) }),
        phone,
      );
      const draft = drafts
        .locator("[data-event-plan-draft]")
        .filter({ hasText: venue.title });
      await expect(draft.locator("time")).toHaveAttribute(
        "datetime",
        venueDate,
      );
      await activate(draft.getByRole("button"), phone);
      const assignment = page.getByRole("dialog", {
        name: copy.EventPlan.assignStep,
      });
      await choose(page, "event-step-owner", personName(authorId), phone);
      await activate(
        assignment.getByRole("button", {
          name: copy.EventPlan.assign,
          exact: true,
        }),
        phone,
      );
      await expect(assignment).toHaveCount(0);
      await expect(draft).toHaveCount(0);
      await expect(timeline.getByRole("link")).toHaveCount(2);
      await expect(work.locator('[data-event-week="-8"]')).toContainText(
        venue.title,
      );
      await expect(progress).toContainText(projectProgress(2));
      expect(
        await database.task.count({
          where: {
            projectId: plan.project.id,
            templateItemId: venue.id,
            ownerId: authorId,
            acceptance: "ACCEPTED",
          },
        }),
      ).toBe(1);
    } finally {
      await Promise.all([author.close(), coworker.close()]);
      await Promise.all(
        people.map(({ id, locale, theme, projectView, updatedAt }) =>
          database.user.update({
            where: { id },
            data: { locale, theme, projectView, updatedAt },
          }),
        ),
      );
    }
  });
}
