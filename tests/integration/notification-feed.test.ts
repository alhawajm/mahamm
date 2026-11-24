import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import {
  dailyDigestNotificationHref,
  dailyDigestNotificationKeyPrefix,
  notificationCursorSchema,
  notificationFeedSchema,
} from "../../src/lib/notifications";
import {
  getNotifications,
  getUnreadNotifications,
  markNotificationsRead,
} from "../../src/server/services/notifications";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("notification-feed");
const { database, fixtureTask, prefix } = fixtures;
let actors: TaskActors;
let sequence = 0;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

function notice(
  taskId: string | null,
  options: Partial<Prisma.NotificationUncheckedCreateInput> = {},
) {
  const key = `${prefix}-notice-${String(sequence++).padStart(3, "0")}`;
  return database.notification.create({
    data: {
      id: key,
      dedupeKey: key,
      userId: actors.requester.id,
      actorId: actors.owner.id,
      type: "COMMENT",
      taskId,
      createdAt: instant,
      ...options,
    },
  });
}

test("shows only the recipient's in-app digests and supports individual and bulk read", async () => {
  const digest = (
    key: string,
    options: Partial<Prisma.NotificationUncheckedCreateInput> = {},
  ) =>
    notice(null, {
      actorId: null,
      type: "DAILY_DIGEST",
      dedupeKey: `${dailyDigestNotificationKeyPrefix}${prefix}:${key}`,
      ...options,
    });
  const earlierAt = new Date("2026-10-27T20:59:59.999Z");
  const [today, earlier, foreign, legacy, emailed, withPayload] =
    await Promise.all([
      digest("today"),
      digest("earlier", { createdAt: earlierAt }),
      digest("foreign", { userId: actors.outsider.id }),
      digest("legacy", { dedupeKey: `digest:${prefix}:legacy` }),
      digest("emailed", { emailedAt: instant }),
      digest("payload", { data: { title: "Private fixture" } }),
    ]);
  const [associatedTask, associatedActor] = await Promise.all([
    digest("task", { taskId: (await fixtureTask({ isPrivate: true })).id }),
    digest("actor", { actorId: actors.owner.id }),
  ]);

  const feed = notificationFeedSchema.parse(
    await getNotifications(database, actors.requester, clock),
  );
  const details = {
    kind: "dailyDigest",
    href: dailyDigestNotificationHref,
    readAt: null,
  };
  expect(feed).toEqual({
    groups: {
      today: [{ ...details, id: today.id, createdAt: instant.toISOString() }],
      earlier: [
        { ...details, id: earlier.id, createdAt: earlierAt.toISOString() },
      ],
    },
    unreadCount: 2,
    nextCursor: null,
  });
  await expect(
    getUnreadNotifications(database, actors.requester),
  ).resolves.toEqual({ unreadCount: 2 });
  await expect(
    markNotificationsRead(database, actors.outsider, { id: today.id }, clock),
  ).resolves.toEqual({ unreadCount: 1 });
  await expect(
    markNotificationsRead(database, actors.admin, { id: today.id }, clock),
  ).resolves.toEqual({ unreadCount: 0 });
  await expect(
    markNotificationsRead(database, actors.requester, { id: today.id }, clock),
  ).resolves.toEqual({ unreadCount: 1 });
  await expect(
    markNotificationsRead(database, actors.requester, { all: true }, clock),
  ).resolves.toEqual({ unreadCount: 0 });
  expect(
    await database.notification.count({
      where: {
        id: {
          in: [
            foreign.id,
            legacy.id,
            emailed.id,
            withPayload.id,
            associatedTask.id,
            associatedActor.id,
          ],
        },
        readAt: null,
      },
    }),
  ).toBe(6);
});

test("feed and badge share current private-task, deleted-task and recipient scope", async () => {
  const shared = await fixtureTask({
    creatorId: actors.owner.id,
    title: "Shared work",
  });
  const first = await notice(shared.id);
  const foreign = await notice(shared.id, { userId: actors.outsider.id });
  const deleted = await fixtureTask();
  const removed = await notice(deleted.id);
  await database.task.delete({ where: { id: deleted.id } });

  const feed = notificationFeedSchema.parse(
    await getNotifications(database, actors.requester, clock),
  );
  expect(feed.groups.today.map(({ id }) => id)).toEqual([first.id]);
  expect(feed.unreadCount).toBe(1);
  await expect(
    getUnreadNotifications(database, actors.requester),
  ).resolves.toEqual({ unreadCount: 1 });

  await database.task.update({
    where: { id: shared.id },
    data: { isPrivate: true },
  });
  await expect(
    getNotifications(database, actors.requester, clock),
  ).resolves.toEqual({
    groups: { today: [], earlier: [] },
    unreadCount: 0,
    nextCursor: null,
  });
  await expect(
    getUnreadNotifications(database, actors.outsider),
  ).resolves.toEqual({ unreadCount: 0 });
  await expect(getUnreadNotifications(database, actors.admin)).resolves.toEqual(
    { unreadCount: 0 },
  );
  await expect(
    markNotificationsRead(database, actors.requester, { all: true }, clock),
  ).resolves.toEqual({
    unreadCount: 0,
  });
  await expect(
    markNotificationsRead(database, actors.outsider, { id: first.id }, clock),
  ).resolves.toEqual({
    unreadCount: 0,
  });
  expect(
    await database.notification.count({
      where: { id: { in: [first.id, foreign.id, removed.id] }, readAt: null },
    }),
  ).toBe(3);
});

test("foreign and missing IDs have the same result, read is idempotent, and deactivation revokes the feed", async () => {
  const task = await fixtureTask();
  const item = await notice(task.id);
  const former = await notice(task.id, { actorId: actors.reviewer.id });
  await database.user.update({
    where: { id: actors.reviewer.id },
    data: { active: false },
  });

  expect(
    (await getNotifications(database, actors.requester, clock)).groups.today,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: former.id, actor: "FORMER_MEMBER" }),
    ]),
  );
  await expect(
    markNotificationsRead(database, actors.outsider, { id: item.id }, clock),
  ).resolves.toEqual(
    await markNotificationsRead(
      database,
      actors.outsider,
      { id: "missing" },
      clock,
    ),
  );
  await expect(
    markNotificationsRead(database, actors.requester, { id: item.id }, clock),
  ).resolves.toEqual({ unreadCount: 1 });
  await expect(
    markNotificationsRead(database, actors.requester, { id: item.id }, clock),
  ).resolves.toEqual({ unreadCount: 1 });
  expect(
    (await database.notification.findUniqueOrThrow({ where: { id: item.id } }))
      .readAt,
  ).toEqual(instant);
  await database.user.update({
    where: { id: actors.requester.id },
    data: { active: false },
  });
  await expect(
    getNotifications(database, actors.requester, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    markNotificationsRead(database, actors.requester, { all: true }, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});

test("groups at Bahrain midnight and pages across fixed-clock ties without repeats", async () => {
  const task = await fixtureTask();
  const earlier = await notice(task.id, {
    createdAt: new Date("2026-10-27T20:59:59.999Z"),
    readAt: instant,
  });
  const midnight = await notice(task.id, {
    createdAt: new Date("2026-10-27T21:00:00.000Z"),
  });
  await Promise.all(Array.from({ length: 33 }, () => notice(task.id)));
  const first = await getNotifications(database, actors.requester, clock);
  expect(first.groups.today).toHaveLength(30);
  expect(first.groups.earlier).toEqual([]);
  expect(first.unreadCount).toBe(34);
  const second = await getNotifications(
    database,
    actors.requester,
    clock,
    notificationCursorSchema.parse(first.nextCursor),
  );
  expect(second.groups.today).toHaveLength(4);
  expect(second.groups.today.at(-1)?.id).toBe(midnight.id);
  expect(second.groups.earlier.map(({ id }) => id)).toEqual([earlier.id]);
  expect(second.nextCursor).toBeNull();
  expect(
    new Set(
      [...first.groups.today, ...second.groups.today].map(({ id }) => id),
    ),
  ).toHaveLength(34);
  await expect(
    markNotificationsRead(database, actors.requester, { all: true }, clock),
  ).resolves.toEqual({ unreadCount: 0 });
});

test("routes current Inbox work and merges only to an accepted visible destination", async () => {
  const request = await fixtureTask({ acceptance: "PENDING" });
  const receipt = await notice(request.id, {
    type: "REQUEST_RECEIVED",
    userId: actors.owner.id,
    actorId: actors.requester.id,
    data: { requestCycle: 1 },
  });
  expect(
    (await getNotifications(database, actors.owner, clock)).groups.today,
  ).toEqual([
    expect.objectContaining({
      id: receipt.id,
      kind: "requestReassigned",
      href: `/inbox?tab=received&task=${request.id}`,
    }),
  ]);
  await database.task.update({
    where: { id: request.id },
    data: { ownerId: actors.outsider.id },
  });
  await expect(getUnreadNotifications(database, actors.owner)).resolves.toEqual(
    { unreadCount: 0 },
  );
  const decline = await notice(request.id, {
    type: "REQUEST_ANSWERED",
    data: { action: "DECLINE", requestCycle: 1, declineReason: "NO_CAPACITY" },
  });
  const target = await fixtureTask();
  const merged = await fixtureTask({
    acceptance: "PENDING",
    status: "DROPPED",
    duplicateOfId: target.id,
  });
  const answer = await notice(merged.id, {
    type: "REQUEST_ANSWERED",
    data: { action: "MERGE", requestCycle: 0 },
  });
  const first = await getNotifications(database, actors.requester, clock);
  expect(first.groups.today).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: decline.id,
        declineReason: "NO_CAPACITY",
        href: `/inbox?tab=sent&task=${request.id}`,
      }),
      expect.objectContaining({
        id: answer.id,
        kind: "requestMerged",
        href: `/tasks/${target.id}`,
      }),
    ]),
  );
  await database.task.update({
    where: { id: target.id },
    data: { isPrivate: true },
  });
  expect(
    (await getNotifications(database, actors.requester, clock)).groups.today,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: answer.id,
        href: `/inbox?tab=sent&task=${merged.id}`,
      }),
    ]),
  );
});
