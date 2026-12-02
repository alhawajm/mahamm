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

  test(`${locale}: reschedule overdue work from Overview`, async ({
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
        data: [shared, privateTask].map((item) => ({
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
      const row = overview.locator(`[data-overview-task="${shared.id}"]`);
      const activate = (control: Locator) =>
        phone ? control.tap() : control.press("Enter");
      const attentionPath = "/api/overview/attention";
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

      await activate(
        row.getByRole("button", {
          name: copy.WeeklyReview.decide,
          exact: true,
        }),
      );
      await activate(
        page.getByRole("menuitem", {
          name: copy.WeeklyReview.actions.NEW_DATE,
          exact: true,
        }),
      );
      const dialog = page.getByRole("dialog", {
        name: copy.MyDay.action.SCHEDULE,
        exact: true,
      });
      await activate(dialog.getByRole("button", { name: copy.MyDay.dueDate }));
      await activate(
        page.getByRole("button", { name: copy.Ui.date.tomorrow, exact: true }),
      );
      const [saved] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname === attentionPath,
        ),
        activate(
          dialog.getByRole("button", {
            name: copy.MyDay.dialogs.saveDate,
            exact: true,
          }),
        ),
      ]);
      expect(saved.status()).toBe(200);
      expect(saved.request().postDataJSON()).toMatchObject({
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
