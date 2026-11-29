import {
  expect,
  test,
  type APIResponse,
  type APIRequestContext,
} from "@playwright/test";
import ar from "../../messages/ar.json" with { type: "json" };
import en from "../../messages/en.json" with { type: "json" };
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS, SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import { fixedClock } from "../../src/lib/clock";
import { calendarDateToStorage } from "../../src/lib/time";
import { issuePushActionToken } from "../../src/server/notify/push-action-token";
import {
  browserTaskDatabase,
  fixtureOrigin,
  signInTaskPersona,
} from "../helpers/task-detail-browser";

const database = browserTaskDatabase("P2-03 signed push actions");
const path = "/api/push/action";
const now = new Date(SEED_REFERENCE_ISO);
const staleSince = new Date("2026-10-21T07:00:00.000Z");
const clock = fixedClock(now);
const ownerId = SEED_IDS.users.ali;
const taskIds = new Set<string>();
const headers = {
  Origin: fixtureOrigin,
  "x-mahamm-test-now": SEED_REFERENCE_ISO,
};

test.use({ trace: "off" });
test.beforeAll(async () => {
  await seedDatabase(database);
});
test.afterEach(async () => {
  const where = { id: { in: [...taskIds] } };
  await database.$transaction([
    database.notification.deleteMany({ where: { taskId: where.id } }),
    database.task.deleteMany({ where }),
  ]);
  taskIds.clear();
});
test.afterAll(async () => database.$disconnect());

async function staleFixture(
  action: "STILL_ON_IT" | "DONE" | "BLOCK",
  isPrivate = false,
) {
  const { task, notice } = await database.$transaction(async (transaction) => {
    const task = await transaction.task.create({
      data: {
        title: "Synthetic signed action task",
        acceptance: "ACCEPTED",
        status: "IN_PROGRESS",
        dueDate: calendarDateToStorage("2026-10-29"),
        ownerId,
        creatorId: ownerId,
        requesterId: ownerId,
        isPrivate,
        createdAt: staleSince,
        startedAt: staleSince,
        lastActivityAt: staleSince,
      },
    });
    const notice = await transaction.notification.create({
      data: {
        type: "STALE_NUDGE",
        userId: ownerId,
        taskId: task.id,
        dedupeKey: `test:stale:${task.id}`,
        data: { lastActivityAt: staleSince.toISOString() },
        createdAt: now,
      },
    });
    return { task, notice };
  });
  taskIds.add(task.id);
  const secret = process.env.MAHAMM_TEST_PUSH_ACTION_SECRET;
  if (!secret)
    throw new Error("The isolated push action signing key is unavailable.");
  const token = issuePushActionToken(
    {
      notificationId: notice.id,
      taskId: task.id,
      userId: ownerId,
      lastActivityAt: staleSince.toISOString(),
      action,
    },
    secret,
    clock,
  );
  return { task, notice, token };
}

async function post(
  request: APIRequestContext,
  token: string,
  extraHeaders: Record<string, string> = {},
  reason?: string,
) {
  try {
    return await request.post(path, {
      headers: { ...headers, ...extraHeaders },
      data: { token, reason },
    });
  } catch {
    throw new Error("The isolated push action request failed.");
  }
}

async function expectError(
  response: APIResponse,
  status: number,
  code: string,
) {
  expect(response.status()).toBe(status);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["set-cookie"]).toBeUndefined();
  expect(await response.json()).toMatchObject({ error: { code } });
}

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: the real worker registers and opens the owner's Blocked reason`, async ({
    page,
  }) => {
    const persona = locale === "ar" ? "huda" : "ali";
    const copy = (locale === "ar" ? ar : en).MyDay;
    const userId = SEED_IDS.users[persona];
    const task = await database.task.create({
      data: {
        title: "Synthetic push reason task",
        acceptance: "ACCEPTED",
        status: "IN_PROGRESS",
        dueDate: calendarDateToStorage("2026-10-29"),
        ownerId: userId,
        creatorId: userId,
        requesterId: userId,
      },
    });
    taskIds.add(task.id);
    await signInTaskPersona(page.request, persona);
    const response = await page.goto(`/tasks/${task.id}?intent=block`);
    expect(response?.headers()["content-security-policy"]).toContain(
      "worker-src 'self'",
    );
    await expect(
      page.getByRole("dialog", { name: copy.action.BLOCK }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: copy.dialogs.reason }),
    ).toBeFocused();
    const script = await page.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js");
      return (await navigator.serviceWorker.ready).active?.scriptURL;
    });
    expect(script).toBe(`${fixtureOrigin}/sw.js`);
    expect(
      await database.task.findUnique({
        where: { id: task.id },
        select: { isBlocked: true },
      }),
    ).toEqual({ isBlocked: false });
  });
}

test("Still on it accepts a same-origin signed POST without creating or requiring a session", async ({
  request,
}) => {
  const { task, notice, token } = await staleFixture("STILL_ON_IT");
  expect((await request.storageState()).cookies).toHaveLength(0);
  const response = await post(request, token);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.json()).toEqual({ ok: true });
  expect((await request.storageState()).cookies).toHaveLength(0);
  await expectError(await post(request, token), 409, "CONFLICT");
  expect(
    await database.task.findUniqueOrThrow({
      where: { id: task.id },
      select: { status: true, lastActivityAt: true },
    }),
  ).toEqual({ status: "IN_PROGRESS", lastActivityAt: now });
  expect(
    await database.notification.findUniqueOrThrow({
      where: { id: notice.id },
      select: { pushActionUsedAt: true },
    }),
  ).toEqual({ pushActionUsedAt: now });
  expect(
    await database.activity.findMany({
      where: { taskId: task.id },
      select: { type: true, actorId: true },
    }),
  ).toEqual([{ type: "UPDATED", actorId: ownerId }]);
});

test("expired, cross-origin and invalid POSTs cannot spend a private owner's Done action", async ({
  request,
}) => {
  const { task, notice, token } = await staleFixture("DONE", true);
  await expectError(
    await post(request, token, { Origin: "https://other.example.invalid" }),
    403,
    "FORBIDDEN",
  );
  await expectError(
    await post(request, token, { "Sec-Fetch-Site": "cross-site" }),
    403,
    "FORBIDDEN",
  );
  await expectError(
    await post(request, token, {
      "x-mahamm-test-now": "2026-10-29T07:00:00.000Z",
    }),
    403,
    "FORBIDDEN",
  );
  await expectError(
    await post(request, "not-a-signed-action"),
    403,
    "FORBIDDEN",
  );
  await expectError(
    await request.post(path, {
      headers,
      data: { token: "unused", action: "DONE" },
    }),
    400,
    "INVALID_INPUT",
  );
  await expectError(
    await request.post(`${path}?token=unused`, { headers, data: {} }),
    400,
    "INVALID_INPUT",
  );
  await expectError(
    await request.post(path, {
      headers: { ...headers, "Content-Type": "text/plain" },
      data: "unused",
    }),
    415,
    "INVALID_INPUT",
  );
  expect(
    await database.notification.findUniqueOrThrow({
      where: { id: notice.id },
      select: { pushActionUsedAt: true },
    }),
  ).toEqual({ pushActionUsedAt: null });
  expect(await database.activity.count({ where: { taskId: task.id } })).toBe(0);
  const done = await post(request, token);
  expect(done.status()).toBe(200);
  expect(done.headers()["cache-control"]).toContain("no-store");
  expect(await done.json()).toEqual({ ok: true });
  expect(
    await database.task.findUniqueOrThrow({
      where: { id: task.id },
      select: { status: true, completedAt: true, isPrivate: true },
    }),
  ).toEqual({ status: "DONE", completedAt: now, isPrivate: true });
  expect(
    await database.activity.findMany({
      where: { taskId: task.id },
      select: { type: true, actorId: true },
    }),
  ).toEqual([{ type: "STATUS_CHANGED", actorId: ownerId }]);
});

test("Blocked requires a reason and spends the signed action only after the ordinary block succeeds", async ({
  request,
}) => {
  const { task, notice, token } = await staleFixture("BLOCK");
  for (const reason of [undefined, " \n  "]) {
    await expectError(
      await post(request, token, {}, reason),
      400,
      "INVALID_INPUT",
    );
  }
  expect(
    await database.notification.findUniqueOrThrow({
      where: { id: notice.id },
      select: { pushActionUsedAt: true },
    }),
  ).toEqual({ pushActionUsedAt: null });
  expect(await database.activity.count({ where: { taskId: task.id } })).toBe(0);
  const reason = "Waiting for the source files.";
  const response = await post(request, token, {}, `  ${reason}  `);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await response.json()).toEqual({ ok: true });
  await expectError(await post(request, token, {}, reason), 409, "CONFLICT");
  expect(
    await database.task.findUniqueOrThrow({
      where: { id: task.id },
      select: {
        status: true,
        isBlocked: true,
        blockedReason: true,
        blockedSince: true,
        lastActivityAt: true,
      },
    }),
  ).toEqual({
    status: "IN_PROGRESS",
    isBlocked: true,
    blockedReason: reason,
    blockedSince: now,
    lastActivityAt: now,
  });
  expect(
    await database.notification.findUniqueOrThrow({
      where: { id: notice.id },
      select: { pushActionUsedAt: true },
    }),
  ).toEqual({ pushActionUsedAt: now });
  expect(
    await database.activity.findMany({
      where: { taskId: task.id },
      select: { type: true, actorId: true, data: true },
    }),
  ).toEqual([{ type: "BLOCKED", actorId: ownerId, data: { reason } }]);
});
