import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import { Prisma } from "../../src/generated/prisma/client";
import { overviewAttentionSchema } from "../../src/lib/overview-attention";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("J7");
const limitKey = "wip.softLimit";
const ownerId = SEED_IDS.users.ali;
const dates = {
  dueDate: calendarDateToStorage("2026-10-27"),
  createdAt: new Date(SEED_REFERENCE_ISO),
  lastActivityAt: new Date(SEED_REFERENCE_ISO),
};

test.beforeAll(async () => {
  await seedDatabase(database);
});
test.afterAll(async () => {
  await database.$disconnect();
});

function statusWrite(
  page: Page,
  taskId: string,
  activate: () => Promise<void>,
) {
  return Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/tasks/${taskId}/status`,
    ),
    activate(),
  ]).then(([response]) => response);
}

test("Overview preserves a newer deadline when an open draft becomes stale", async ({
  browser,
}) => {
  const actorId = SEED_IDS.users.mohamed;
  const id = `j07-overview-stale-${randomUUID()}`;
  const openedDate = "2026-10-01";
  const newerDate = "2026-10-08";
  const draftDate = "2026-10-29";
  const originalPreferences = await database.user.findUniqueOrThrow({
    where: { id: actorId },
    select: { locale: true, updatedAt: true },
  });
  const context = await browser.newContext({
    baseURL: fixtureOrigin,
    extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
  });
  try {
    await database.user.update({
      where: { id: actorId },
      data: { locale: "en" },
    });
    await database.task.create({
      data: {
        ...dates,
        id,
        title: "Check the room booking",
        ownerId,
        creatorId: ownerId,
        requesterId: ownerId,
        dueDate: calendarDateToStorage(openedDate),
        acceptance: "ACCEPTED",
        status: "TODO",
      },
    });
    await signInTaskPersona(context.request, "mohamed");
    const page = await context.newPage();
    await page.clock.install({ time: new Date(SEED_REFERENCE_ISO) });
    const waitForAttention = (method: "GET" | "POST") =>
      page.waitForResponse(
        (response) =>
          response.request().method() === method &&
          new URL(response.url()).pathname === "/api/overview/attention",
      );
    const [openingRead] = await Promise.all([
      waitForAttention("GET"),
      page.goto("/overview"),
    ]);
    expect(openingRead.status()).toBe(200);
    const opening = overviewAttentionSchema
      .parse(await openingRead.json())
      .tasks.find((task) => task.id === id);
    expect(opening?.dueDate).toBe(openedDate);

    const row = page.locator(`[data-overview-task="${id}"]`);
    const decide = row.getByRole("button", {
      name: en.WeeklyReview.decide,
      exact: true,
    });
    const newDate = page.getByRole("menuitem", {
      name: en.WeeklyReview.actions.NEW_DATE,
      exact: true,
    });
    const dialog = page.getByRole("dialog", {
      name: en.MyDay.action.SCHEDULE,
      exact: true,
    });
    const dateField = dialog.getByRole("button", { name: en.MyDay.dueDate });
    await decide.press("Enter");
    await newDate.press("Enter");
    await expect(dateField).toContainText("1 Oct 2026");
    await dateField.press("Enter");
    await page
      .getByRole("button", { name: en.Ui.date.tomorrow, exact: true })
      .press("Enter");
    await expect(dateField).toContainText("29 Oct 2026");

    const changed = await context.request.patch(`/api/tasks/${id}`, {
      headers: { Origin: fixtureOrigin },
      data: { dueDate: newerDate },
    });
    expect(changed.status()).toBe(200);
    const [refetch] = await Promise.all([
      waitForAttention("GET"),
      page.clock.fastForward(5 * 60_000),
    ]);
    expect(refetch.status()).toBe(200);
    const refreshed = overviewAttentionSchema
      .parse(await refetch.json())
      .tasks.find((task) => task.id === id);
    expect(refreshed?.dueDate).toBe(newerDate);
    expect(refreshed?.revision).not.toBe(opening?.revision);
    await expect(row).toContainText(`${refreshed?.daysLate} working days late`);
    await expect(dateField).toContainText("29 Oct 2026");

    const [saved] = await Promise.all([
      waitForAttention("POST"),
      dialog
        .getByRole("button", { name: en.MyDay.dialogs.saveDate, exact: true })
        .press("Enter"),
    ]);
    expect(saved.request().postDataJSON()).toMatchObject({
      action: "NEW_DATE",
      taskId: id,
      dueDate: draftDate,
      revision: opening?.revision,
    });
    expect(saved.status()).toBe(409);
    expect(await saved.json()).toEqual({
      error: { code: "CONFLICT", messageKey: "TaskErrors.conflict" },
    });
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByText(en.MyDay.changed, { exact: true }),
    ).toBeVisible();

    await decide.press("Enter");
    await newDate.press("Enter");
    await expect(dateField).toContainText("8 Oct 2026");
    await expect(
      database.task.findUniqueOrThrow({
        where: { id },
        select: { dueDate: true },
      }),
    ).resolves.toEqual({ dueDate: calendarDateToStorage(newerDate) });
  } finally {
    try {
      await context.close();
    } finally {
      await database.notification.deleteMany({ where: { taskId: id } });
      await database.task.deleteMany({ where: { id } });
      await database.user.update({
        where: { id: actorId },
        data: originalPreferences,
      });
    }
  }
});

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: split overdue tasks from My Day, Review and Overview`, async ({
    browser,
  }) => {
    test.slow();
    const phone = locale === "ar";
    const copy = phone ? ar : en;
    const actorId = SEED_IDS.users.mohamed;
    const prefix = `j07-split-${randomUUID()}`;
    const sources = [
      {
        id: `${prefix}-day`,
        title: "Prepare the event · جهّز الفعالية",
        followUp: `${prefix} · Confirm the venue`,
        isPrivate: true,
      },
      {
        id: `${prefix}-review`,
        title: "Arrange catering · رتّب الضيافة",
        followUp: `${prefix} · اطلب عرض سعر`,
        isPrivate: false,
      },
      {
        id: `${prefix}-overview`,
        title: "Finish the launch plan · أكمل خطة الإطلاق",
        followUp: `${prefix} · Confirm the launch date`,
        isPrivate: false,
      },
    ] as const;
    const [day, review, overview] = sources;
    const newDueDate = "2026-10-29";
    const fixtureTasks = {
      OR: [
        { id: { in: sources.map(({ id }) => id) } },
        { title: { in: sources.map(({ followUp }) => followUp) } },
      ],
    };
    const originalPreferences = await database.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { locale: true, theme: true, updatedAt: true },
    });
    const context = await browser.newContext({
      baseURL: fixtureOrigin,
      viewport: phone
        ? { width: 375, height: 844 }
        : { width: 1440, height: 1000 },
      hasTouch: phone,
      isMobile: phone,
      extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
    });
    try {
      await database.user.update({
        where: { id: actorId },
        data: { locale, theme: phone ? "DARK" : "LIGHT" },
      });
      await database.task.createMany({
        data: sources.map(({ id, title, isPrivate }) => ({
          ...dates,
          id,
          title,
          isPrivate,
          dueDate: calendarDateToStorage("2026-09-24"),
          ownerId: actorId,
          creatorId: actorId,
          requesterId: actorId,
          acceptance: "ACCEPTED",
          status: "TODO",
          priority: "HIGH",
        })),
      });
      await signInTaskPersona(context.request, "mohamed");
      const page = await context.newPage();
      const activate = (control: Locator) =>
        phone ? control.tap() : control.press("Enter");
      const button = (scope: Page | Locator, name: string) =>
        scope.getByRole("button", { name, exact: true });
      const menuItem = (name: string) =>
        page.getByRole("menuitem", { name, exact: true });
      const standalone = page.getByRole("dialog", {
        name: copy.TaskSplit.dialog,
      });
      const waitApi = (method: "GET" | "POST", path: string) =>
        page.waitForResponse(
          (response) =>
            response.request().method() === method &&
            new URL(response.url()).pathname === path,
        );

      async function open(path: string, api: string) {
        const [read, navigation] = await Promise.all([
          waitApi("GET", api),
          page.goto(path),
        ]);
        expect(read.status()).toBe(200);
        expect(navigation?.status()).toBe(200);
      }

      async function fill(dialog: Locator, title: string) {
        const input = dialog.getByRole("textbox", {
          name: copy.TaskSplit.title,
        });
        const save = button(dialog, copy.TaskSplit.save);
        await expect(input).toBeFocused();
        await expect(save).toBeDisabled();
        await input.fill(title);
        await expect(save).toBeDisabled();
        await activate(
          dialog.getByRole("button", { name: copy.TaskSplit.dueDate }),
        );
        await activate(button(page, copy.Ui.date.tomorrow));
        await expect(save).toBeEnabled();
        return { input, save };
      }

      async function submit(api: string, save: Locator) {
        const [response] = await Promise.all([
          waitApi("POST", api),
          activate(save),
        ]);
        return response;
      }

      await open("/", "/api/my-day");
      const dayRow = page.locator(
        `section[aria-labelledby="my-day-overdue-heading"] [data-task-id="${day.id}"]`,
      );
      await activate(button(dayRow, copy.MyDay.more));
      await activate(menuItem(copy.MyDay.action.SPLIT));
      const dayDraft = await fill(standalone, day.followUp);
      const daySaved = await submit(
        `/api/tasks/${day.id}/split`,
        dayDraft.save,
      );
      expect(daySaved.status()).toBe(200);
      await expect(standalone).toHaveCount(0);
      await expect(dayRow).toHaveCount(0);

      await open("/review", "/api/review");
      const reviewRegion = page.getByRole("region", {
        name: copy.WeeklyReview.title,
      });
      await activate(button(reviewRegion, copy.WeeklyReview.next));
      const needsDecision = reviewRegion.getByRole("region", {
        name: copy.WeeklyReview.sections.decisions,
      });
      const reviewRow = needsDecision
        .getByRole("listitem")
        .filter({ hasText: review.title });
      await activate(button(reviewRow, copy.WeeklyReview.decide));
      const reviewDialog = page.getByRole("dialog", {
        name: copy.WeeklyReview.decide,
      });
      await activate(button(reviewDialog, copy.WeeklyReview.actions.SPLIT));
      const reviewDraft = await fill(reviewDialog, review.followUp);
      const reviewSaved = await submit("/api/review", reviewDraft.save);
      expect(reviewSaved.status()).toBe(200);
      await expect(reviewDialog).toHaveCount(0);
      await expect(reviewRow).toHaveCount(0);
      await expect(
        needsDecision.getByRole("heading", { level: 2 }),
      ).toBeFocused();

      const overviewApi = "/api/overview/attention";
      await open("/overview", overviewApi);
      const overviewRow = page.locator(`[data-overview-task="${overview.id}"]`);
      await activate(button(overviewRow, copy.WeeklyReview.decide));
      await activate(menuItem(copy.WeeklyReview.actions.SPLIT));
      const overviewDraft = await fill(standalone, overview.followUp);

      let interruptReply = true;
      await page.route(`**${overviewApi}`, async (route) => {
        if (!interruptReply || route.request().method() !== "POST")
          return route.continue();
        interruptReply = false;
        const completed = await route.fetch();
        expect(completed.status()).toBe(200);
        await route.fulfill({ status: 503 });
      });
      const interrupted = await submit(overviewApi, overviewDraft.save);
      expect(interrupted.status()).toBe(503);
      await expect(
        page.getByText(copy.MyDay.couldNotSave, { exact: true }),
      ).toBeVisible();
      await expect(overviewDraft.input).toHaveValue(overview.followUp);
      const overviewSaved = await submit(overviewApi, overviewDraft.save);
      expect(overviewSaved.status()).toBe(200);
      expect(overviewSaved.request().postDataJSON()).toEqual(
        interrupted.request().postDataJSON(),
      );
      await expect(standalone).toHaveCount(0);
      await expect(overviewRow).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: copy.Overview.attention }),
      ).toBeFocused();

      for (const source of sources) {
        await expect(
          database.task.findUniqueOrThrow({ where: { id: source.id } }),
        ).resolves.toMatchObject({
          status: "DROPPED",
          dropReason: copy.TaskDetail.splitReason,
        });
        await expect(
          database.task.findMany({ where: { title: source.followUp } }),
        ).resolves.toMatchObject([
          {
            status: "TODO",
            acceptance: "ACCEPTED",
            dueDate: calendarDateToStorage(newDueDate),
            isPrivate: source.isPrivate,
            ownerId: actorId,
            requesterId: actorId,
            priority: "HIGH",
          },
        ]);
      }

      expect((await page.goto(`/tasks/${overview.id}`))?.status()).toBe(200);
      const followUp = await database.task.findFirstOrThrow({
        where: { title: overview.followUp },
        select: { id: true },
      });
      const followUpPath = `/tasks/${followUp.id}`;
      const followUpLink = page.getByRole("link", {
        name: copy.TaskDetail.activity.openFollowUp,
      });
      await expect(followUpLink).toHaveAttribute("href", followUpPath);
      await activate(followUpLink);
      await expect(page).toHaveURL(`${fixtureOrigin}${followUpPath}`, {
        timeout: 30_000,
      });
      await expect(
        page.getByRole("heading", { name: overview.followUp, exact: true }),
      ).toBeVisible({ timeout: 20_000 });
    } finally {
      try {
        await context.close();
      } finally {
        const ids = (
          await database.task.findMany({
            where: fixtureTasks,
            select: { id: true },
          })
        ).map(({ id }) => id);
        await database.notification.deleteMany({
          where: { taskId: { in: ids } },
        });
        await database.task.deleteMany({ where: { id: { in: ids } } });
        await database.user.update({
          where: { id: actorId },
          data: originalPreferences,
        });
      }
    }
  });

  test(`${locale}: pause one task to start another, or start anyway`, async ({
    browser,
  }) => {
    const phone = locale === "ar";
    const copy = phone ? ar : en;
    const dialogs = copy.MyDay.dialogs;
    const prefix = `j07-wip-${randomUUID()}`;
    const targetId = `${prefix}-start`;
    const pausedId = `${prefix}-pause`;
    const anywayId = `${prefix}-anyway`;
    const otherId = `${prefix}-other-owner`;
    const pausedTitle = "Confirm the room · تأكيد القاعة";
    const otherTitle = "Other owner's fixture · مهمة موظف آخر";
    const [originalLimit, originalPreferences] = await Promise.all([
      database.setting.findUnique({ where: { key: limitKey } }),
      database.user.findUniqueOrThrow({
        where: { id: ownerId },
        select: { locale: true, theme: true, updatedAt: true },
      }),
    ]);
    const context = await browser.newContext({
      baseURL: fixtureOrigin,
      viewport: phone
        ? { width: 375, height: 844 }
        : { width: 1440, height: 1000 },
      hasTouch: phone,
      isMobile: phone,
      extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
    });
    try {
      await database.setting.upsert({
        where: { key: limitKey },
        create: { key: limitKey, value: 1 },
        update: { value: 1 },
      });
      await database.user.update({
        where: { id: ownerId },
        data: { locale, theme: phone ? "DARK" : "LIGHT" },
      });
      await database.task.createMany({
        data: (
          [
            {
              id: targetId,
              title: "Send the invite · أرسل الدعوة",
              ownerId,
              status: "TODO",
            },
            {
              id: pausedId,
              title: pausedTitle,
              ownerId,
              status: "IN_PROGRESS",
            },
            {
              id: anywayId,
              title: "Prepare a reply · جهّز الرد",
              ownerId,
              status: "TODO",
            },
            {
              id: otherId,
              title: otherTitle,
              ownerId: SEED_IDS.users.sara,
              status: "IN_PROGRESS",
            },
          ] as const
        ).map(({ status, ...item }) => ({
          ...item,
          ...dates,
          status,
          creatorId: item.ownerId,
          requesterId: item.ownerId,
          acceptance: "ACCEPTED",
          startedAt: status === "IN_PROGRESS" ? dates.createdAt : null,
        })),
      });
      await signInTaskPersona(context.request, "ali");
      const page = await context.newPage();
      const detail = page.locator("[data-task-detail]");
      const prompt = page.getByRole("dialog", { name: dialogs.wipTitle });
      const button = (region: Locator, label: string) =>
        region.getByRole("button", { name: label, exact: true });
      const activate = (control: Locator) =>
        phone ? control.tap() : control.press("Enter");
      const taskStatus = (id: string) =>
        database.task.findUniqueOrThrow({
          where: { id },
          select: { status: true },
        });

      async function openPrompt(taskId: string) {
        expect((await page.goto(`/tasks/${taskId}`))?.status()).toBe(200);
        await expect(page.locator("html")).toHaveAttribute(
          "dir",
          phone ? "rtl" : "ltr",
        );
        const start = button(detail, copy.MyDay.action.START);
        await expect(start).toBeEnabled({ timeout: 20_000 });
        const bounced = await statusWrite(page, taskId, () => activate(start));
        expect(bounced.status()).toBe(409);
        expect(await bounced.json()).toEqual({
          error: { code: "WIP_LIMIT", messageKey: "TaskErrors.wipLimit" },
        });
        await expect(prompt).toBeVisible();
        await expect(taskStatus(taskId)).resolves.toEqual({ status: "TODO" });
      }

      await openPrompt(targetId);
      const pauseOne = button(prompt, dialogs.pauseOne);
      await expect(pauseOne).toBeEnabled();
      await activate(pauseOne);
      const choose = prompt.getByRole("combobox", { name: dialogs.pauseTask });
      const pauseAndStart = button(prompt, dialogs.pauseAndStart);
      await expect(pauseAndStart).toBeDisabled();
      await activate(choose);
      const selected = page.getByRole("option", {
        name: pausedTitle,
        exact: true,
      });
      await expect(selected).toBeVisible();
      await expect(
        page.getByRole("option", { name: otherTitle, exact: true }),
      ).toHaveCount(0);
      await activate(selected);
      await expect(pauseAndStart).toBeEnabled();
      const paused = await statusWrite(page, targetId, () =>
        activate(pauseAndStart),
      );
      expect(paused.status()).toBe(200);
      expect(paused.request().postDataJSON()).toMatchObject({
        action: "START",
        pauseTaskId: pausedId,
      });
      await expect(prompt).toHaveCount(0);
      await expect(button(detail, copy.MyDay.action.COMPLETE)).toBeVisible();
      await expect(taskStatus(targetId)).resolves.toEqual({
        status: "IN_PROGRESS",
      });
      await expect(taskStatus(pausedId)).resolves.toEqual({ status: "TODO" });
      await expect(taskStatus(otherId)).resolves.toEqual({
        status: "IN_PROGRESS",
      });

      await openPrompt(anywayId);
      const anyway = await statusWrite(page, anywayId, () =>
        activate(button(prompt, dialogs.startAnyway)),
      );
      expect(anyway.status()).toBe(200);
      expect(anyway.request().postDataJSON()).toEqual({
        action: "START",
        startAnyway: true,
      });
      await expect(prompt).toHaveCount(0);
      await expect(taskStatus(anywayId)).resolves.toEqual({
        status: "IN_PROGRESS",
      });
      await expect(taskStatus(targetId)).resolves.toEqual({
        status: "IN_PROGRESS",
      });
    } finally {
      try {
        await context.close();
      } finally {
        await database.notification.deleteMany({
          where: { taskId: { startsWith: prefix } },
        });
        await database.task.deleteMany({
          where: { id: { startsWith: prefix } },
        });
        await database.user.update({
          where: { id: ownerId },
          data: originalPreferences,
        });
        if (originalLimit) {
          const value =
            originalLimit.value === null
              ? Prisma.JsonNull
              : originalLimit.value;
          await database.setting.upsert({
            where: { key: limitKey },
            create: { key: limitKey, value },
            update: { value },
          });
        } else await database.setting.deleteMany({ where: { key: limitKey } });
      }
    }
  });

  test(`${locale}: reschedule, hand over and drop overdue work from Overview`, async ({
    browser,
  }) => {
    const phone = locale === "ar";
    const copy = phone ? ar : en;
    const actorId = SEED_IDS.users.mohamed;
    const prefix = `j07-overview-${randomUUID()}`;
    const shared = {
      id: `${prefix}-shared`,
      title: "Confirm the print order · تأكيد طلب الطباعة",
      ownerId,
      dueDate: calendarDateToStorage("2026-10-01"),
      isPrivate: false,
    };
    const handover = {
      ...shared,
      id: `${prefix}-handover`,
      title: "Update the guest list · تحديث قائمة الضيوف",
    };
    const privateTask = {
      id: `${prefix}-private`,
      title: "Personal reminder · تذكير شخصي",
      ownerId: SEED_IDS.users.sara,
      dueDate: calendarDateToStorage("2026-09-30"),
      isPrivate: true,
    };
    const newDueDate = "2026-10-29";
    const originalPreferences = await database.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { locale: true, theme: true, updatedAt: true },
    });
    const context = await browser.newContext({
      baseURL: fixtureOrigin,
      viewport: phone
        ? { width: 375, height: 844 }
        : { width: 1440, height: 1000 },
      hasTouch: phone,
      isMobile: phone,
      extraHTTPHeaders: { "x-mahamm-test-now": SEED_REFERENCE_ISO },
    });
    try {
      await database.user.update({
        where: { id: actorId },
        data: { locale, theme: phone ? "DARK" : "LIGHT" },
      });
      await database.task.createMany({
        data: [shared, handover, privateTask].map((item) => ({
          ...dates,
          ...item,
          creatorId: item.ownerId,
          requesterId: item.ownerId,
          acceptance: "ACCEPTED",
          status: "TODO",
        })),
      });
      await signInTaskPersona(context.request, "mohamed");
      const page = await context.newPage();
      const overview = page.getByRole("region", {
        name: copy.Overview.attention,
        exact: true,
      });
      const taskRow = (id: string) =>
        overview.locator(`[data-overview-task="${id}"]`);
      const row = taskRow(shared.id);
      const activate = (control: Locator) =>
        phone ? control.tap() : control.press("Enter");
      const attentionPath = "/api/overview/attention";
      const decide = (target: Locator) =>
        target.getByRole("button", {
          name: copy.WeeklyReview.decide,
          exact: true,
        });
      const actionButton = (dialog: Locator, name: string) =>
        dialog.getByRole("button", { name, exact: true });

      async function openDecision(
        target: Locator,
        action: "SCHEDULE" | "HAND_OVER" | "DROP",
      ) {
        await activate(decide(target));
        await activate(
          page.getByRole("menuitem", {
            name: copy.WeeklyReview.actions[
              action === "SCHEDULE" ? "NEW_DATE" : action
            ],
            exact: true,
          }),
        );
        return page.getByRole("dialog", {
          name: copy.MyDay.action[action],
          exact: true,
        });
      }

      async function submit(control: Locator) {
        const [response] = await Promise.all([
          page.waitForResponse(
            (result) =>
              result.request().method() === "POST" &&
              new URL(result.url()).pathname === attentionPath,
          ),
          activate(control),
        ]);
        expect(response.status()).toBe(200);
        return response.request().postDataJSON();
      }

      const [loaded, navigation] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === "GET" &&
            new URL(response.url()).pathname === attentionPath,
        ),
        page.goto("/overview"),
      ]);
      expect(navigation?.status()).toBe(200);
      expect(loaded.status()).toBe(200);
      const loadedBody = await loaded.text();
      expect(JSON.parse(loadedBody)).toMatchObject({
        actorId,
        tasks: expect.arrayContaining([
          expect.objectContaining({ id: shared.id }),
        ]),
      });
      expect(loadedBody).not.toContain(privateTask.id);
      expect(loadedBody).not.toContain(privateTask.title);
      await expect(page.locator("html")).toHaveAttribute(
        "dir",
        phone ? "rtl" : "ltr",
      );
      await expect(row.getByRole("link", { name: shared.title })).toBeVisible();
      await expect(
        overview.getByText(privateTask.title, { exact: true }),
      ).toHaveCount(0);

      const dialog = await openDecision(row, "SCHEDULE");
      await activate(dialog.getByRole("button", { name: copy.MyDay.dueDate }));
      await activate(
        page.getByRole("button", { name: copy.Ui.date.tomorrow, exact: true }),
      );
      expect(
        await submit(actionButton(dialog, copy.MyDay.dialogs.saveDate)),
      ).toMatchObject({
        action: "NEW_DATE",
        taskId: shared.id,
        dueDate: newDueDate,
      });
      await expect(dialog).toHaveCount(0);
      await expect(row).toHaveCount(0);
      await expect(
        overview.getByRole("heading", { name: copy.Overview.attention }),
      ).toBeFocused();
      await expect(
        database.task.findUniqueOrThrow({
          where: { id: shared.id },
          select: { dueDate: true, ownerId: true, status: true },
        }),
      ).resolves.toEqual({
        dueDate: calendarDateToStorage(newDueDate),
        ownerId,
        status: "TODO",
      });

      const remaining = taskRow(handover.id);
      const recipient = phone ? "سارة" : "Sara";
      const newOwnerId = SEED_IDS.users.sara;
      const handoverDialog = await openDecision(remaining, "HAND_OVER");
      await activate(
        handoverDialog.getByRole("combobox", {
          name: copy.MyDay.dialogs.newOwner,
          exact: true,
        }),
      );
      await activate(
        page.getByRole("option", { name: recipient, exact: true }),
      );
      expect(
        await submit(actionButton(handoverDialog, copy.MyDay.action.HAND_OVER)),
      ).toMatchObject({
        action: "HAND_OVER",
        taskId: handover.id,
        ownerId: newOwnerId,
      });
      await expect(handoverDialog).toHaveCount(0);
      await expect(
        remaining.getByText(recipient, { exact: true }),
      ).toBeVisible();
      await expect(decide(remaining)).toBeFocused();

      const dropDialog = await openDecision(remaining, "DROP");
      const drop = actionButton(dropDialog, copy.MyDay.action.DROP);
      const reason = phone
        ? "لم نعد بحاجة إلى القائمة."
        : "The list is no longer needed.";
      await expect(drop).toBeDisabled();
      await dropDialog
        .getByRole("textbox", { name: copy.MyDay.dialogs.reason })
        .fill(reason);
      expect(await submit(drop)).toMatchObject({
        action: "DROP",
        taskId: handover.id,
        reason,
      });
      await expect(dropDialog).toHaveCount(0);
      await expect(remaining).toHaveCount(0);
      await expect(
        overview.getByRole("heading", { name: copy.Overview.attention }),
      ).toBeFocused();
      await expect(
        database.task.findUniqueOrThrow({
          where: { id: handover.id },
          select: {
            ownerId: true,
            dueDate: true,
            status: true,
            dropReason: true,
          },
        }),
      ).resolves.toEqual({
        ownerId: newOwnerId,
        dueDate: handover.dueDate,
        status: "DROPPED",
        dropReason: reason,
      });
    } finally {
      try {
        await context.close();
      } finally {
        await database.notification.deleteMany({
          where: { taskId: { startsWith: prefix } },
        });
        await database.task.deleteMany({
          where: { id: { startsWith: prefix } },
        });
        await database.user.update({
          where: { id: actorId },
          data: originalPreferences,
        });
      }
    }
  });
}
