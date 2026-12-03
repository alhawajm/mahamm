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
  weeklySummaryHref,
  weeklySummaryNotificationPrefix,
  weeklySummaryNotificationType,
} from "../../src/lib/weekly-summary";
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

test("keeps weekly summaries out of old clients and applies the recipient's current role", async () => {
  const weekStart = "2026-10-25";
  const summary = (
    key: string,
    options: Partial<Prisma.NotificationUncheckedCreateInput> = {},
  ) =>
    notice(null, {
      userId: actors.manager.id,
      actorId: null,
      type: weeklySummaryNotificationType,
      dedupeKey: `${weeklySummaryNotificationPrefix}${prefix}:${key}`,
      data: { weekStart },
      ...options,
    });
  const digest = await notice(null, {
    userId: actors.manager.id,
    actorId: null,
    type: "DAILY_DIGEST",
    dedupeKey: `${dailyDigestNotificationKeyPrefix}${prefix}:legacy-view`,
  });
  const [own, foreign, member, legacyKey, emailed] = await Promise.all([
    summary("own"),
    summary("other-manager", { userId: actors.executive.id }),
    summary("member", { userId: actors.outsider.id }),
    summary("legacy-key", { dedupeKey: `summary:${prefix}:legacy` }),
    summary("email", { emailedAt: instant }),
  ]);

  const manager = actors.manager;
  const current = { includeWeeklySummary: true, reminderVersion: 2 } as const;
  const previous = { reminderVersion: 2 } as const;
  const badge = (options: typeof current | typeof previous) =>
    getUnreadNotifications(database, manager, options);
  const feed = async (options: typeof current | typeof previous) =>
    notificationFeedSchema.parse(
      await getNotifications(database, manager, clock, undefined, options),
    );
  const oldFeed = await feed(previous);
  expect(oldFeed.groups.today.map(({ id }) => id)).toEqual([digest.id]);
  expect(oldFeed.unreadCount).toBe(1);
  await expect(badge(previous)).resolves.toEqual({ unreadCount: 1 });
  await expect(
    markNotificationsRead(database, manager, { id: own.id }, clock, previous),
  ).resolves.toEqual({ unreadCount: 1 });
  await expect(
    markNotificationsRead(database, manager, { all: true }, clock, previous),
  ).resolves.toEqual({ unreadCount: 0 });

  const newFeed = await feed(current);
  expect(newFeed.groups.today).toHaveLength(2);
  expect(newFeed.groups.today).toContainEqual({
    id: own.id,
    createdAt: instant.toISOString(),
    readAt: null,
    kind: "weeklySummary",
    weekStart,
    href: weeklySummaryHref(weekStart),
  });
  expect(newFeed.unreadCount).toBe(1);
  await expect(badge(current)).resolves.toEqual({ unreadCount: 1 });
  await expect(
    getUnreadNotifications(database, actors.outsider, current),
  ).resolves.toEqual({ unreadCount: 0 });
  await expect(
    markNotificationsRead(
      database,
      actors.executive,
      { id: own.id },
      clock,
      current,
    ),
  ).resolves.toEqual({ unreadCount: 1 });

  await database.user.update({
    where: { id: manager.id },
    data: { role: "MEMBER" },
  });
  expect((await feed(current)).groups.today.map(({ id }) => id)).toEqual([
    digest.id,
  ]);
  await expect(badge(current)).resolves.toEqual({ unreadCount: 0 });
  await expect(
    markNotificationsRead(database, manager, { all: true }, clock, current),
  ).resolves.toEqual({ unreadCount: 0 });
  expect(
    await database.notification.count({
      where: {
        id: { in: [own.id, foreign.id, member.id, legacyKey.id, emailed.id] },
        readAt: null,
      },
    }),
  ).toBe(5);

  await database.user.update({
    where: { id: manager.id },
    data: { role: "MANAGER" },
  });
  await expect(
    markNotificationsRead(database, manager, { id: own.id }, clock, current),
  ).resolves.toEqual({ unreadCount: 0 });
  expect((await feed(current)).groups.today).toContainEqual(
    expect.objectContaining({ id: own.id, readAt: instant.toISOString() }),
  );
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

test("scheduled reminders keep their original deadline and open the requester's task or Sent Inbox", async () => {
  const overdue = await fixtureTask({
    title: "A shared overdue task",
    status: "DONE",
  });
  const request = await fixtureTask({
    title: "A request awaiting a decision",
    acceptance: "PENDING",
    dueDate: null,
  });
  const originalDue = "2026-10-21";
  const [late, waiting] = await Promise.all([
    notice(overdue.id, {
      type: "OVERDUE_REQUESTER",
      actorId: null,
      data: { dueDate: originalDue },
    }),
    notice(request.id, {
      type: "REQUEST_NO_RESPONSE",
      actorId: null,
      data: {},
    }),
  ]);
  const items = [
    expect.objectContaining({
      id: late.id,
      kind: "overdueRequester",
      actor: null,
      taskTitle: overdue.title,
      dueDate: originalDue,
      href: `/tasks/${overdue.id}`,
    }),
    expect.objectContaining({
      id: waiting.id,
      kind: "requestNoResponse",
      actor: null,
      taskTitle: request.title,
      dueDate: null,
      href: `/inbox?tab=sent&task=${request.id}`,
    }),
  ];
  const first = notificationFeedSchema.parse(
    await getNotifications(database, actors.requester, clock),
  );
  expect(first.groups.today).toHaveLength(2);
  expect(first.groups.today).toEqual(expect.arrayContaining(items));
  expect(first.unreadCount).toBe(2);
  await database.task.update({
    where: { id: request.id },
    data: { acceptance: "ACCEPTED", dueDate: overdue.dueDate },
  });
  expect(
    (await getNotifications(database, actors.requester, clock)).groups.today,
  ).toEqual(expect.arrayContaining(items));
  await expect(
    markNotificationsRead(
      database,
      actors.requester,
      { id: waiting.id },
      clock,
    ),
  ).resolves.toEqual({ unreadCount: 1 });
  await expect(
    markNotificationsRead(database, actors.requester, { all: true }, clock),
  ).resolves.toEqual({ unreadCount: 0 });
});

test("scheduled task notices never expose private work or stale recipient access", async () => {
  const shared = await fixtureTask();
  const privateTask = await fixtureTask({
    isPrivate: true,
    creatorId: actors.manager.id,
    requesterId: actors.manager.id,
    ownerId: actors.manager.id,
  });
  const removed = await fixtureTask();
  const date = "2026-10-21";
  const [management, ...hidden] = await Promise.all([
    notice(shared.id, {
      type: "ESCALATED",
      actorId: null,
      userId: actors.manager.id,
      data: { dueDate: date },
    }),
    notice(shared.id, { type: "ESCALATED", actorId: null }),
    notice(shared.id, {
      type: "OVERDUE_REQUESTER",
      actorId: null,
      userId: actors.manager.id,
    }),
    notice(shared.id, {
      type: "REQUEST_NO_RESPONSE",
      actorId: null,
      userId: actors.manager.id,
    }),
    notice(privateTask.id, {
      type: "ESCALATED",
      actorId: null,
      userId: actors.manager.id,
    }),
    notice(privateTask.id, {
      type: "OVERDUE_REQUESTER",
      actorId: null,
      userId: actors.manager.id,
    }),
    notice(privateTask.id, {
      type: "REQUEST_NO_RESPONSE",
      actorId: null,
      userId: actors.manager.id,
    }),
    notice(removed.id, { type: "OVERDUE_REQUESTER", actorId: null }),
    notice(shared.id, { type: "OVERDUE_REQUESTER" }),
  ]);
  await database.task.delete({ where: { id: removed.id } });
  const feed = notificationFeedSchema.parse(
    await getNotifications(database, actors.manager, clock),
  );
  expect(feed.groups.today).toEqual([
    expect.objectContaining({
      id: management.id,
      kind: "escalated",
      actor: null,
      dueDate: date,
      href: `/tasks/${shared.id}`,
    }),
  ]);
  expect(feed.unreadCount).toBe(1);
  await expect(
    getUnreadNotifications(database, actors.manager),
  ).resolves.toEqual({ unreadCount: 1 });
  await expect(
    getUnreadNotifications(database, actors.requester),
  ).resolves.toEqual({ unreadCount: 0 });
  await database.user.update({
    where: { id: actors.manager.id },
    data: { role: "MEMBER" },
  });
  expect(
    (await getNotifications(database, actors.manager, clock)).groups.today,
  ).toEqual([]);
  await expect(
    getUnreadNotifications(database, actors.manager),
  ).resolves.toEqual({ unreadCount: 0 });
  for (const recipient of [actors.manager, actors.requester]) {
    await expect(
      markNotificationsRead(database, recipient, { all: true }, clock),
    ).resolves.toEqual({ unreadCount: 0 });
  }
  expect(
    await database.notification.count({
      where: {
        id: { in: [management, ...hidden].map(({ id }) => id) },
        readAt: null,
      },
    }),
  ).toBe(hidden.length + 1);
});

test("current clients get requester stale history without exposing private tasks or owner nudges", async () => {
  const shared = await fixtureTask({ status: "IN_PROGRESS" });
  const privateTask = await fixtureTask({
    isPrivate: true,
    ownerId: actors.requester.id,
    requesterId: actors.requester.id,
    creatorId: actors.requester.id,
    status: "IN_PROGRESS",
  });
  const stale = await notice(shared.id, {
    type: "STALE_REQUESTER",
    actorId: null,
    data: { lastActivityAt: shared.lastActivityAt.toISOString() },
  });
  const [overdue] = await Promise.all([
    notice(shared.id, { type: "OVERDUE_REQUESTER", actorId: null }),
    notice(shared.id, {
      type: "STALE_REQUESTER",
      actorId: null,
      userId: actors.manager.id,
    }),
    notice(privateTask.id, { type: "STALE_REQUESTER", actorId: null }),
    notice(privateTask.id, { type: "STALE_NUDGE", actorId: null }),
  ]);

  const options = { reminderVersion: 1 } as const;
  const previous = await getNotifications(
    database,
    actors.requester,
    clock,
    undefined,
    options,
  );
  expect(previous.groups.today.map(({ id }) => id)).toEqual([overdue.id]);
  await expect(
    getUnreadNotifications(database, actors.requester, options),
  ).resolves.toEqual({ unreadCount: 1 });
  await expect(
    markNotificationsRead(
      database,
      actors.requester,
      { all: true },
      clock,
      options,
    ),
  ).resolves.toEqual({ unreadCount: 0 });
  await expect(
    getUnreadNotifications(database, actors.requester),
  ).resolves.toEqual({ unreadCount: 1 });
  await expect(
    getUnreadNotifications(database, actors.manager),
  ).resolves.toEqual({ unreadCount: 0 });

  await database.task.update({
    where: { id: shared.id },
    data: { status: "DONE", lastActivityAt: instant, completedAt: instant },
  });
  const current = notificationFeedSchema.parse(
    await getNotifications(database, actors.requester, clock),
  );
  expect(current.groups.today).toHaveLength(2);
  expect(current.groups.today).toContainEqual({
    id: stale.id,
    kind: "staleRequester",
    actor: null,
    taskTitle: shared.title,
    href: `/tasks/${shared.id}`,
    dueDate: null,
    declineReason: null,
    readAt: null,
    createdAt: instant.toISOString(),
  });
  await expect(
    markNotificationsRead(database, actors.requester, { id: stale.id }, clock),
  ).resolves.toEqual({ unreadCount: 0 });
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
