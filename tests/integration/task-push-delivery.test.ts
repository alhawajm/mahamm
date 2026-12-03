import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import type { PushNoticePayload } from "../../src/lib/push-notice";
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";
import { queueDueSoon } from "../../src/server/jobs/due-soon";
import { runFailureSummary } from "../../src/server/jobs/failure-summary";
import { deliverHeldPush } from "../../src/server/jobs/held-push";
import { notify } from "../../src/server/notify";
import { verifyPushActionToken } from "../../src/server/notify/push-action-token";
import { createTaskPushDelivery } from "../../src/server/notify/task-push-delivery";
import type { WebPushTransport } from "../../src/server/notify/web-push";
import {
  before,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("phone-delivery");
const { database, fixtureTask, prefix } = fixtures;
const actionSecret = "local-fixture-action-key-minimum-32-bytes";
const date = "2026-10-28";
const schedule = {
  now: instant,
  date,
  workingDay: true,
  defaultQuietStart: "19:00",
  defaultQuietEnd: "07:00",
};
let actors: TaskActors;
let sequence = 0;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.jobRun.deleteMany({
    where: {
      OR: [
        { runKey: { startsWith: `pushRate:${prefix}` } },
        { runKey: { startsWith: `heldPush:${prefix}` } },
      ],
    },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

function device(userId: string, time = before) {
  return database.pushSubscription.create({
    data: {
      userId,
      endpoint: `https://fcm.googleapis.com/fcm/send/${prefix}-${++sequence}`,
      p256dh: "test-only-encryption-key",
      auth: "test-only-auth-key",
      createdAt: time,
    },
  });
}

function pushNotice(
  taskId: string,
  extras: Partial<Prisma.NotificationUncheckedCreateInput> = {},
) {
  const id = `${prefix}-notice-${++sequence}`;
  return database.notification.create({
    data: {
      id,
      userId: actors.owner.id,
      type: "MENTIONED",
      taskId,
      dedupeKey: id,
      actorId: actors.creator.id,
      createdAt: before,
      pushHeldAt: before,
      ...extras,
    },
  });
}

function driver(send: WebPushTransport, now = instant) {
  return createTaskPushDelivery(database, send, now, actionSecret);
}

test("queues the existing authorized task event only for a subscribed recipient and a push channel", async () => {
  await device(actors.owner.id);
  const pending = await fixtureTask({ acceptance: "PENDING" });
  const accepted = await fixtureTask();
  await database.$transaction(async (transaction) => {
    await notify(transaction, actors.creator, pending, instant, {
      type: "REQUEST_RECEIVED",
      requestCycle: 0,
    });
    await notify(
      transaction,
      actors.creator,
      accepted,
      instant,
      { type: "DIRECT_ASSIGNED", ownerChange: 1 },
      { type: "BLOCKED", blockCycle: 1, mentionIds: [actors.outsider.id] },
    );
  });
  const notices = await database.notification.findMany({
    where: { taskId: { in: [pending.id, accepted.id] } },
    select: { type: true, pushHeldAt: true },
    orderBy: [{ type: "asc" }, { id: "asc" }],
  });
  expect(notices).toEqual([
    { type: "BLOCKED", pushHeldAt: null },
    { type: "BLOCKED", pushHeldAt: null },
    { type: "DIRECT_ASSIGNED", pushHeldAt: null },
    { type: "REQUEST_RECEIVED", pushHeldAt: instant },
  ]);
  const request = await database.notification.findFirstOrThrow({
    where: { taskId: pending.id, type: "REQUEST_RECEIVED" },
  });
  const send = vi.fn<WebPushTransport>().mockResolvedValue("accepted");
  const transport = driver(send);
  await expect(
    transport({
      notificationId: request.id,
      userId: actors.owner.id,
      runKey: "fixture",
    }),
  ).resolves.toBe("delivered");
  expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({
    lang: "en",
    href: `/inbox?tab=received&task=${pending.id}`,
    body: pending.title,
  });
  await database.jobRun.deleteMany({
    where: { runKey: `pushRate:${request.id}` },
  });
});

test.each([
  {
    locale: "en" as const,
    title: "Your request was recorded",
    body: "Recorded by \u2068Sara\u2069 · \u2068Sponsor list\u2069 · Due Thu 29 Oct",
  },
  {
    locale: "ar" as const,
    title: "تم تسجيل طلبك",
    body: "بواسطة \u2068سارة\u2069 · \u2068Sponsor list\u2069 · الموعد الخميس، 29 أكتوبر",
  },
])(
  "sends the verbal request receipt details in $locale",
  async ({ locale, title, body }) => {
    await Promise.all([
      device(actors.requester.id),
      database.user.update({
        where: { id: actors.requester.id },
        data: { locale },
      }),
      database.user.update({
        where: { id: actors.creator.id },
        data: { nameEn: "Sara", nameAr: "سارة" },
      }),
    ]);
    const task = await fixtureTask({
      ownerId: actors.creator.id,
      title: "Sponsor\nlist",
    });
    const notice = await pushNotice(task.id, {
      type: "VERBAL_REQUEST_RECEIPT",
      userId: actors.requester.id,
      data: { dueDate: "2026-10-29" },
    });
    const send = vi.fn<WebPushTransport>().mockResolvedValue("accepted");
    await expect(
      driver(send)({
        notificationId: notice.id,
        userId: actors.requester.id,
        runKey: "fixture",
      }),
    ).resolves.toBe("delivered");
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({
      lang: locale,
      recipientId: actors.requester.id,
      title,
      body,
      href: `/tasks/${task.id}`,
    });
  },
);

test("retires hidden verbal receipts and uses generic copy if the recorder is no longer active", async () => {
  await device(actors.requester.id);
  const [privateTask, changedTask, sharedTask] = await Promise.all(
    Array.from({ length: 3 }, () =>
      fixtureTask({ ownerId: actors.creator.id }),
    ),
  );
  const [privateNotice, changedNotice, sharedNotice] = await Promise.all(
    [privateTask, changedTask, sharedTask].map((task) =>
      pushNotice(task.id, {
        type: "VERBAL_REQUEST_RECEIPT",
        userId: actors.requester.id,
        data: { dueDate: "2026-10-29" },
      }),
    ),
  );
  await Promise.all([
    database.task.update({
      where: { id: privateTask.id },
      data: { isPrivate: true },
    }),
    database.task.update({
      where: { id: changedTask.id },
      data: { requesterId: actors.outsider.id },
    }),
    database.user.update({
      where: { id: actors.creator.id },
      data: { active: false },
    }),
  ]);
  const send = vi.fn<WebPushTransport>().mockResolvedValue("accepted");
  const sendReceipt = driver(send);
  const delivery = (notificationId: string) =>
    sendReceipt({
      notificationId,
      userId: actors.requester.id,
      runKey: "fixture",
    });
  await expect(delivery(privateNotice.id)).resolves.toBe("retired");
  await expect(delivery(changedNotice.id)).resolves.toBe("retired");
  expect(send).not.toHaveBeenCalled();
  await expect(delivery(sharedNotice.id)).resolves.toBe("delivered");
  expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({
    title: "Your request was recorded",
    body: "You have an update on a task.",
    href: `/tasks/${sharedTask.id}`,
  });
});

test("sends private stale nudges only to the owner, signs supported actions, and expires a dead device", async () => {
  const [active, dead, other] = await Promise.all([
    device(actors.owner.id),
    device(actors.owner.id),
    device(actors.manager.id),
  ]);
  await database.user.update({
    where: { id: actors.owner.id },
    data: { locale: "ar" },
  });
  const task = await fixtureTask({
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    status: "IN_PROGRESS",
    title: "Secret fixture task title",
    description: "Secret fixture notes",
  });
  const data = { lastActivityAt: task.lastActivityAt.toISOString() };
  const [ownerNotice, managerNotice] = await Promise.all([
    pushNotice(task.id, { type: "STALE_NUDGE", actorId: null, data }),
    pushNotice(task.id, {
      type: "STALE_NUDGE",
      actorId: null,
      data,
      userId: actors.manager.id,
    }),
  ]);
  const send = vi
    .fn<WebPushTransport>()
    .mockImplementation(async (entry) =>
      entry.endpoint === dead.endpoint ? "gone" : "accepted",
    );
  const transport = driver(send);
  await expect(
    deliverHeldPush(database, { ...schedule, transport }),
  ).resolves.toMatchObject({
    delivered: 0,
    retired: 0,
    failed: 0,
  });
  expect(send).toHaveBeenCalledTimes(2);
  for (const [destination, json] of send.mock.calls) {
    expect(destination.endpoint === other.endpoint).toBe(false);
    expect(json.includes("Secret fixture")).toBe(false);
    const payload = JSON.parse(json) as PushNoticePayload;
    expect(payload).toMatchObject({
      lang: "ar",
      recipientId: actors.owner.id,
      href: `/tasks/${task.id}`,
      body: expect.any(String),
    });
    expect(payload.actions?.map(({ action }) => action)).toEqual([
      "STILL_ON_IT",
      "DONE",
      "BLOCK",
    ]);
    for (const action of payload.actions?.slice(0, 2) ?? []) {
      expect(
        verifyPushActionToken(action.token ?? "", actionSecret, instant),
      ).toMatchObject({
        userId: actors.owner.id,
        deviceId: destination.endpoint === dead.endpoint ? dead.id : active.id,
        taskId: task.id,
        notificationId: ownerNotice.id,
        action: action.action,
      });
    }
    expect(payload.actions?.[2]?.token).toBeUndefined();
  }
  expect(
    await database.pushSubscription.findUnique({ where: { id: dead.id } }),
  ).toBeNull();
  expect(
    await database.pushSubscription.findUnique({ where: { id: active.id } }),
  ).toMatchObject({
    lastSuccessAt: instant,
  });
  expect(
    await database.notification.findUnique({ where: { id: managerNotice.id } }),
  ).toMatchObject({
    pushedAt: null,
  });
});

test("retires answered requests and hands reviews only to the current reviewer", async () => {
  await device(actors.owner.id);
  const answered = await fixtureTask();
  const reassigned = await fixtureTask({
    status: "IN_REVIEW",
    reviewerId: actors.reviewer.id,
  });
  const openReview = await fixtureTask({
    status: "IN_REVIEW",
    reviewerId: actors.owner.id,
  });
  await Promise.all([
    pushNotice(answered.id, { type: "REQUEST_RECEIVED" }),
    pushNotice(reassigned.id, { type: "REVIEW_REQUESTED" }),
    pushNotice(openReview.id, { type: "REVIEW_REQUESTED" }),
  ]);
  const send = vi.fn<WebPushTransport>().mockResolvedValue("accepted");
  await expect(
    deliverHeldPush(database, { ...schedule, transport: driver(send) }),
  ).resolves.toMatchObject({ delivered: 1, retired: 2, failed: 0 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({
    href: `/tasks/${openReview.id}`,
  });
});

test("reserves five individual shared pushes and one localized summary across repeated ticks", async () => {
  await device(actors.owner.id);
  const task = await fixtureTask({ title: "Burst fixture" });
  for (let index = 0; index < 8; index++) await pushNotice(task.id);
  const firstTwoSends = Promise.withResolvers<void>();
  let sends = 0;
  const send = vi.fn<WebPushTransport>().mockImplementation(async () => {
    if (++sends === 2) firstTwoSends.resolve();
    await firstTwoSends.promise;
    return "accepted";
  });
  const transport = driver(send);
  const outcomes = await Promise.all([
    deliverHeldPush(database, { ...schedule, transport }),
    deliverHeldPush(database, { ...schedule, transport }),
  ]);
  expect(outcomes).toEqual([
    expect.objectContaining({ failed: 0, unrecordedFailures: 0 }),
    expect.objectContaining({ failed: 0, unrecordedFailures: 0 }),
  ]);
  expect(send).toHaveBeenCalledTimes(6);
  const payloads = send.mock.calls.map(
    ([, json]) => JSON.parse(json) as PushNoticePayload,
  );
  expect(payloads.filter(({ body }) => body === task.title)).toHaveLength(5);
  expect(payloads.filter(({ tag }) => tag === "shared-updates")).toEqual([
    {
      title: "Mahamm",
      body: "You have 6 updates.",
      lang: "en",
      recipientId: actors.owner.id,
      href: "/",
      tag: "shared-updates",
    },
  ]);
  await deliverHeldPush(database, { ...schedule, transport });
  expect(send).toHaveBeenCalledTimes(6);
});

test("queues one due-time reminder per owner and deadline and retires an expired held reminder", async () => {
  await device(actors.owner.id);
  const dueDate = calendarDateToStorage(date);
  const soon = await fixtureTask({ dueDate, dueTime: "11:00" });
  const later = await fixtureTask({ dueDate, dueTime: "11:01" });
  const past = await fixtureTask({ dueDate, dueTime: "10:00" });
  const noTime = await fixtureTask({ dueDate });
  const closed = await fixtureTask({
    dueDate,
    dueTime: "10:15",
    status: "DONE",
  });
  const noDevice = await fixtureTask({
    dueDate,
    dueTime: "10:15",
    ownerId: actors.outsider.id,
  });
  await queueDueSoon(database, { ...schedule, workingDay: false });
  await queueDueSoon(database, schedule);
  await queueDueSoon(database, schedule);
  const notices = await database.notification.findMany({
    where: {
      taskId: {
        in: [soon.id, later.id, past.id, noTime.id, closed.id, noDevice.id],
      },
    },
    select: { id: true, taskId: true, type: true, pushHeldAt: true },
  });
  expect(notices).toEqual([
    expect.objectContaining({
      taskId: soon.id,
      type: "DUE_SOON",
      pushHeldAt: instant,
    }),
  ]);
  await database.user.update({
    where: { id: actors.owner.id },
    data: { quietStart: "09:00", quietEnd: "11:15" },
  });
  const send = vi.fn<WebPushTransport>().mockResolvedValue("accepted");
  await expect(
    deliverHeldPush(database, { ...schedule, transport: driver(send) }),
  ).resolves.toMatchObject({
    delivered: 0,
    retired: 0,
  });
  const expiry = deadlineInstant(date, "11:15");
  await expect(
    deliverHeldPush(database, {
      ...schedule,
      now: expiry,
      transport: driver(send, expiry),
    }),
  ).resolves.toMatchObject({
    delivered: 0,
    retired: 1,
  });
  expect(send).not.toHaveBeenCalled();
  await database.jobRun.deleteMany({
    where: { runKey: `heldPush:${notices[0].id}` },
  });
});

test("private push failures do not affect worker or administrator figures", async () => {
  await device(actors.owner.id);
  const task = await fixtureTask({
    status: "IN_PROGRESS",
    isPrivate: true,
    requesterId: actors.owner.id,
    creatorId: actors.owner.id,
  });
  const notice = await pushNotice(task.id, {
    type: "STALE_NUDGE",
    actorId: null,
    data: {
      lastActivityAt: task.lastActivityAt.toISOString(),
    },
  });
  const send = vi.fn<WebPushTransport>().mockResolvedValue("failed");
  const nextDay = fixedClock(deadlineInstant("2026-10-29", "06:00"));
  const baseline = await runFailureSummary(database, nextDay);
  await expect(
    deliverHeldPush(database, { ...schedule, transport: driver(send) }),
  ).resolves.toMatchObject({
    delivered: 0,
    failed: 0,
  });
  expect(
    await database.jobRun.findUnique({
      where: { runKey: `heldPush:${notice.id}` },
    }),
  ).toMatchObject({
    ok: false,
    details: { private: true, state: "failed" },
  });
  const summary = await runFailureSummary(database, nextDay);
  expect(summary.failedRuns).toBe(baseline.failedRuns);
  expect(summary.affectedJobs).toBe(baseline.affectedJobs);
});
