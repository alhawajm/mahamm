import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import ar from "../../messages/ar.json";
import en from "../../messages/en.json";
import type { Prisma } from "../../src/generated/prisma/client";
import {
  eventRequestBatchHref,
  eventRequestBatchNotificationType,
} from "../../src/lib/notification-summary";
import { notificationFeedSchema } from "../../src/lib/notifications";
import { deadlineInstant } from "../../src/lib/time";
import {
  deliverHeldPush,
  type HeldPushTransport,
} from "../../src/server/jobs/held-push";
import { notifyEventRequestBatch } from "../../src/server/notify";
import { createTaskPushDelivery } from "../../src/server/notify/task-push-delivery";
import type { WebPushTransport } from "../../src/server/notify/web-push";
import {
  getNotifications,
  getUnreadNotifications,
  markNotificationsRead,
} from "../../src/server/services/notifications";
import {
  before,
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("event-request-batch");
const { database, fixtureTask, prefix } = fixtures;
const visibility = { includeEventRequestBatches: true } as const;
const date = "2026-10-28";
const options = {
  now: instant,
  date,
  workingDay: true,
  defaultQuietStart: "19:00",
  defaultQuietEnd: "07:00",
};
let actors: TaskActors;
let sequence = 0;

function createBatch() {
  return database.eventRequestBatch.create({
    data: { id: `${prefix}-batch-${++sequence}` },
  });
}

function request(batchId: string, ownerId = actors.owner.id) {
  return fixtureTask({
    title: `Private delivery sentinel ${++sequence}`,
    requesterId: actors.creator.id,
    ownerId,
    acceptance: "PENDING",
    eventRequestBatchId: batchId,
  });
}

function post(batchId: string, userId = actors.owner.id) {
  return database.$transaction((transaction) =>
    notifyEventRequestBatch(
      transaction,
      actors.creator,
      { batchId, userId },
      instant,
    ),
  );
}

function device(userId: string, time = before) {
  return database.pushSubscription.create({
    data: {
      userId,
      endpoint: `https://fcm.googleapis.com/fcm/send/${prefix}-${++sequence}`,
      p256dh: "fixture-encryption-key",
      auth: "fixture-auth-key",
      createdAt: time,
    },
  });
}

function scheduler() {
  return {
    ...fixtures.wrappedTransactions((transaction) => transaction),
    jobRun: database.jobRun,
    notification: new Proxy(database.notification, {
      get(delegate, operation, receiver) {
        if (operation === "findMany")
          return (args: Prisma.NotificationFindManyArgs) =>
            delegate.findMany({
              ...args,
              where: {
                AND: [args.where ?? {}, { userId: { startsWith: prefix } }],
              },
            });
        return Reflect.get(delegate, operation, receiver);
      },
    }),
  };
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  const notices = await database.notification.findMany({
    where: { userId: { startsWith: prefix } },
    select: { id: true },
  });
  await database.jobRun.deleteMany({
    where: {
      runKey: {
        in: notices.flatMap(({ id }) => [`heldPush:${id}`, `pushRate:${id}`]),
      },
    },
  });
  await fixtures.cleanup();
  await database.eventRequestBatch.deleteMany({
    where: { id: { startsWith: prefix } },
  });
});
afterAll(fixtures.dispose);

test("writes one generic notice per recipient and shares authorization across feed, badge and mark read", async () => {
  const batch = await createBatch();
  const first = await request(batch.id);
  const second = await request(batch.id);
  await request(batch.id, actors.creator.id);
  await Promise.all([
    post(batch.id),
    post(batch.id),
    post(batch.id, actors.creator.id),
    post(batch.id, actors.outsider.id),
  ]);
  const notices = await database.notification.findMany({
    where: { eventRequestBatchId: batch.id },
  });
  expect(notices).toHaveLength(1);
  const [notice] = notices;
  expect(notice).toMatchObject({
    type: eventRequestBatchNotificationType,
    dedupeKey: `req:${batch.id}:${actors.owner.id}`,
    data: {},
    taskId: null,
    projectId: null,
    pushHeldAt: null,
    batchPushHeldAt: null,
  });
  const expected = {
    kind: "eventRequestBatch",
    id: notice.id,
    href: eventRequestBatchHref,
    createdAt: instant.toISOString(),
    readAt: null,
  };
  const feed = () =>
    getNotifications(database, actors.owner, clock, undefined, visibility);
  expect(notificationFeedSchema.parse(await feed()).groups.today).toEqual([
    expected,
  ]);
  await expect(
    getUnreadNotifications(database, actors.outsider, visibility),
  ).resolves.toEqual({ unreadCount: 0 });
  await expect(
    getNotifications(database, actors.owner, clock),
  ).resolves.toMatchObject({
    unreadCount: 0,
    groups: { today: [], earlier: [] },
  });
  await markNotificationsRead(database, actors.owner, { id: notice.id }, clock);
  expect((await feed()).groups.today).toEqual([expected]);

  await database.task.update({
    where: { id: first.id },
    data: { ownerId: actors.outsider.id },
  });
  expect((await feed()).groups.today).toEqual([expected]);
  await expect(
    markNotificationsRead(
      database,
      actors.owner,
      { id: notice.id },
      clock,
      visibility,
    ),
  ).resolves.toEqual({ unreadCount: 0 });
  expect((await feed()).groups.today).toEqual([
    { ...expected, readAt: instant.toISOString() },
  ]);
  await database.task.update({
    where: { id: second.id },
    data: { isPrivate: true },
  });
  expect((await feed()).groups.today).toEqual([]);
});

test.each([
  ["en", en],
  ["ar", ar],
] as const)(
  "delivers one generic %s push after quiet hours to devices registered before the batch",
  async (locale, copy) => {
    const batch = await createBatch();
    const first = await request(batch.id);
    await request(batch.id);
    const activeDevice = await device(actors.owner.id);
    await device(actors.owner.id, new Date(instant.getTime() + 1));
    await database.user.update({
      where: { id: actors.owner.id },
      data: { locale, quietStart: "09:00", quietEnd: "11:00" },
    });
    await post(batch.id);
    const notice = await database.notification.findFirstOrThrow({
      where: { eventRequestBatchId: batch.id },
    });
    expect(notice).toMatchObject({
      batchPushHeldAt: instant,
      pushHeldAt: null,
    });
    const send = vi.fn<WebPushTransport>().mockResolvedValue("accepted");
    const duringQuiet = createTaskPushDelivery(database, send, instant, null);
    expect(
      (
        await deliverHeldPush(scheduler(), {
          ...options,
          transport: duringQuiet,
        })
      ).delivered,
    ).toBe(0);
    expect(send).not.toHaveBeenCalled();

    await database.task.update({
      where: { id: first.id },
      data: { ownerId: actors.outsider.id },
    });
    const now = deadlineInstant(date, "11:00");
    const transport = createTaskPushDelivery(database, send, now, null);
    expect(
      (await deliverHeldPush(scheduler(), { ...options, now, transport }))
        .delivered,
    ).toBe(1);
    expect(
      (await deliverHeldPush(scheduler(), { ...options, now, transport }))
        .delivered,
    ).toBe(0);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].endpoint).toBe(activeDevice.endpoint);
    expect(JSON.parse(send.mock.calls[0][1])).toEqual({
      title: copy.PushDelivery.testTitle,
      body: copy.Notifications.eventRequestBatch,
      lang: locale,
      recipientId: actors.owner.id,
      href: eventRequestBatchHref,
      tag: `notice-${notice.id}`,
    });
    await expect(
      database.notification.findUnique({ where: { id: notice.id } }),
    ).resolves.toMatchObject({ batchPushHeldAt: null, pushedAt: now });
  },
);

test("drains both hold queues in time order and skips a notice removed before its claim", async () => {
  const firstBatch = await createBatch();
  const withdrawnBatch = await createBatch();
  await request(firstBatch.id);
  await request(withdrawnBatch.id);
  await device(actors.owner.id);
  await post(firstBatch.id);
  await post(withdrawnBatch.id);

  const first = await database.notification.update({
    where: { dedupeKey: `req:${firstBatch.id}:${actors.owner.id}` },
    data: { batchPushHeldAt: before },
  });
  const withdrawn = await database.notification.findUniqueOrThrow({
    where: { dedupeKey: `req:${withdrawnBatch.id}:${actors.owner.id}` },
  });
  const individualRequest = await fixtureTask({
    acceptance: "PENDING",
    requesterId: actors.creator.id,
  });
  const individual = await database.notification.create({
    data: {
      type: "REQUEST_RECEIVED",
      taskId: individualRequest.id,
      userId: actors.owner.id,
      actorId: actors.creator.id,
      dedupeKey: `${prefix}-individual-request`,
      createdAt: before,
      pushHeldAt: deadlineInstant(date, "09:30"),
    },
  });
  const transport = vi.fn<HeldPushTransport>(async ({ notificationId }) => {
    if (notificationId === first.id) {
      await database.notification.delete({ where: { id: withdrawn.id } });
    }
    return "delivered";
  });

  await expect(
    deliverHeldPush(scheduler(), { ...options, transport }),
  ).resolves.toEqual({
    delivered: 2,
    retired: 0,
    failed: 0,
    unrecordedFailures: 0,
  });
  expect(
    transport.mock.calls.map(([{ notificationId }]) => notificationId),
  ).toEqual([first.id, individual.id]);
  await expect(
    database.jobRun.findUnique({
      where: { runKey: `heldPush:${withdrawn.id}` },
    }),
  ).resolves.toBeNull();
});

test("uses request phone preferences and checks the remaining requests again before provider delivery", async () => {
  const optedOut = await createBatch();
  const open = await createBatch();
  await request(optedOut.id);
  const pending = await request(open.id, actors.reviewer.id);
  await device(actors.owner.id);
  await device(actors.reviewer.id);
  await post(optedOut.id);
  await post(open.id, actors.reviewer.id);
  await database.user.update({
    where: { id: actors.owner.id },
    data: { notificationPrefs: { REQUEST_RECEIVED: { push: false } } },
  });
  const send = vi.fn<WebPushTransport>().mockResolvedValue("accepted");
  const driver = createTaskPushDelivery(database, send, instant, null);
  const transport = vi.fn<typeof driver>(async (delivery) => {
    await database.task.update({
      where: { id: pending.id },
      data: { acceptance: "ACCEPTED" },
    });
    return driver(delivery);
  });
  await expect(
    deliverHeldPush(scheduler(), { ...options, transport }),
  ).resolves.toMatchObject({ delivered: 0, retired: 2 });
  expect(transport).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  await expect(
    getUnreadNotifications(database, actors.owner, visibility),
  ).resolves.toEqual({ unreadCount: 1 });
  await expect(
    getUnreadNotifications(database, actors.reviewer, visibility),
  ).resolves.toEqual({ unreadCount: 0 });
});
