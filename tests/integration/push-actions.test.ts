import { randomBytes } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type {
  Notification,
  Prisma,
  Task,
} from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import { calendarDateToStorage } from "../../src/lib/time";
import { issuePushActionToken } from "../../src/server/notify/push-action-token";
import { applyPushAction } from "../../src/server/services/push-actions";
import type { TaskErrorCode } from "../../src/server/services/task-transaction";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("push-actions");
const { database, fixtureTask, activity } = fixtures;
const secret = randomBytes(32).toString("hex");
const staleSince = new Date("2026-10-21T07:00:00.000Z");
const expires = fixedClock(new Date("2026-10-29T07:00:00.000Z"));
type Claims = Parameters<typeof issuePushActionToken>[0];
type Action = Claims["action"];
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

function staleTask(overrides: Partial<Prisma.TaskUncheckedCreateInput> = {}) {
  return fixtureTask({
    status: "IN_PROGRESS",
    createdAt: staleSince,
    startedAt: staleSince,
    lastActivityAt: staleSince,
    ...overrides,
  });
}

function nudge(task: Task, userId = task.ownerId, issuedAt = instant) {
  return database.notification.create({
    data: {
      type: "STALE_NUDGE",
      taskId: task.id,
      projectId: task.projectId,
      userId,
      dedupeKey: `fixture:stale:${task.id}:${userId}:${task.lastActivityAt.toISOString()}`,
      data: { lastActivityAt: task.lastActivityAt.toISOString() },
      createdAt: issuedAt,
    },
  });
}

function token(
  task: Task,
  notice: Notification,
  action: Action,
  issued = clock,
  overrides: Partial<Claims> = {},
) {
  return issuePushActionToken(
    {
      notificationId: notice.id,
      taskId: task.id,
      userId: notice.userId,
      lastActivityAt: task.lastActivityAt.toISOString(),
      action,
      ...overrides,
    },
    secret,
    issued,
  );
}

async function claimTime(notice: Notification) {
  return (
    await database.notification.findUniqueOrThrow({
      where: { id: notice.id },
      select: { pushActionUsedAt: true },
    })
  ).pushActionUsedAt;
}

async function rejectUnchanged(
  task: Task,
  notice: Notification,
  work: () => Promise<unknown>,
  code: TaskErrorCode,
) {
  const claimedAt = await claimTime(notice);
  await fixtures.unchangedAfterRejection(task, work, code);
  expect(await claimTime(notice)).toEqual(claimedAt);
}

test("a signed phone action requires its active subscription and cannot move to another account or device", async () => {
  const task = await staleTask();
  const notice = await nudge(task);
  const addDevice = (userId: string, label: string) =>
    database.pushSubscription.create({
      data: {
        userId,
        endpoint: `https://fcm.googleapis.com/wp/${userId}-${label}`,
        p256dh: "local-fixture-public-key",
        auth: "local-fixture-auth",
      },
    });
  const [original, other, spare] = await Promise.all([
    addDevice(actors.owner.id, "original"),
    addDevice(actors.requester.id, "other"),
    addDevice(actors.owner.id, "spare"),
  ]);
  const byOther = token(task, notice, "DONE", clock, { deviceId: other.id });
  const removed = token(task, notice, "DONE", clock, { deviceId: original.id });
  await database.pushSubscription.delete({ where: { id: original.id } });
  for (const candidate of [byOther, removed]) {
    await rejectUnchanged(
      task,
      notice,
      () => applyPushAction(database, candidate, secret, clock),
      "FORBIDDEN",
    );
  }
  const active = token(task, notice, "DONE", clock, { deviceId: spare.id });
  await applyPushAction(database, active, secret, clock);
  expect(await claimTime(notice)).toEqual(instant);
});

test("Still on it resets this stale period once and a later period can be acknowledged", async () => {
  const task = await staleTask();
  const notice = await nudge(task);
  const initial = token(task, notice, "STILL_ON_IT");
  await applyPushAction(database, initial, secret, clock);
  const acknowledged = await database.task.findUniqueOrThrow({
    where: { id: task.id },
  });
  expect(acknowledged).toMatchObject({
    ownerId: actors.owner.id,
    status: "IN_PROGRESS",
    lastActivityAt: instant,
    updatedAt: instant,
  });
  expect(await claimTime(notice)).toEqual(instant);
  expect(await activity(task.id)).toMatchObject([
    {
      actorId: actors.owner.id,
      type: "UPDATED",
      data: { fields: ["lastActivityAt"], source: "STALE_NUDGE" },
      createdAt: instant,
    },
  ]);
  await rejectUnchanged(
    acknowledged,
    notice,
    () => applyPushAction(database, initial, secret, clock),
    "CONFLICT",
  );

  const followingWeek = new Date("2026-11-04T07:00:00.000Z");
  const later = fixedClock(followingWeek);
  const nextNotice = await nudge(acknowledged, actors.owner.id, followingWeek);
  await applyPushAction(
    database,
    token(acknowledged, nextNotice, "STILL_ON_IT", later),
    secret,
    later,
  );
  expect(await claimTime(nextNotice)).toEqual(followingWeek);
  expect(await activity(task.id)).toHaveLength(2);
});

test("Done completes an active task through the ordinary lifecycle and attributes its notice to the owner", async () => {
  const task = await staleTask({
    plannedDate: calendarDateToStorage("2026-10-30"),
  });
  const notice = await nudge(task);
  await applyPushAction(database, token(task, notice, "DONE"), secret, clock);
  expect(
    await database.task.findUniqueOrThrow({ where: { id: task.id } }),
  ).toMatchObject({
    status: "DONE",
    completedAt: instant,
    lastActivityAt: instant,
    plannedDate: null,
    ownerId: actors.owner.id,
  });
  expect(await activity(task.id)).toMatchObject([
    {
      type: "STATUS_CHANGED",
      actorId: actors.owner.id,
      createdAt: instant,
      data: { from: "IN_PROGRESS", to: "DONE", action: "COMPLETE" },
    },
  ]);
  expect(
    await database.notification.findMany({
      where: { taskId: task.id, type: "TASK_DONE" },
      select: { userId: true, actorId: true },
    }),
  ).toEqual([{ userId: actors.requester.id, actorId: actors.owner.id }]);
  expect(await claimTime(notice)).toEqual(instant);
});

test("Blocked requires a reason and applies the usual task, activity, and notice changes once", async () => {
  const task = await staleTask();
  const notice = await nudge(task);
  const signed = token(task, notice, "BLOCK");
  for (const invalid of [undefined, " \n\t"]) {
    await rejectUnchanged(
      task,
      notice,
      () => applyPushAction(database, signed, secret, clock, invalid),
      "INVALID_INPUT",
    );
  }
  const reason = "Waiting for the supplier's confirmation.";
  await applyPushAction(database, signed, secret, clock, ` ${reason} `);
  const blocked = await database.task.findUniqueOrThrow({
    where: { id: task.id },
  });
  expect(blocked).toMatchObject({
    status: "IN_PROGRESS",
    isBlocked: true,
    blockedReason: reason,
    blockedSince: instant,
    lastActivityAt: instant,
    updatedAt: instant,
    ownerId: actors.owner.id,
  });
  expect(await activity(task.id)).toMatchObject([
    {
      type: "BLOCKED",
      actorId: actors.owner.id,
      createdAt: instant,
      data: { reason },
    },
  ]);
  expect(await claimTime(notice)).toEqual(instant);
  await rejectUnchanged(
    blocked,
    notice,
    () =>
      applyPushAction(database, signed, secret, clock, "A different reason."),
    "CONFLICT",
  );
  expect(
    await database.notification.findMany({
      where: { taskId: task.id, type: "BLOCKED" },
      select: { actorId: true, userId: true, data: true, createdAt: true },
    }),
  ).toEqual([
    {
      actorId: actors.owner.id,
      userId: actors.requester.id,
      data: { blockCycle: 1 },
      createdAt: instant,
    },
  ]);
});

test("a stale Blocked action cannot overwrite an existing block or spend its claim", async () => {
  const task = await staleTask({
    isBlocked: true,
    blockedReason: "Waiting for approval.",
    blockedSince: staleSince,
  });
  const notice = await nudge(task);
  const signed = token(task, notice, "BLOCK");
  await rejectUnchanged(
    task,
    notice,
    () => applyPushAction(database, signed, secret, clock, "Another reason."),
    "CONFLICT",
  );
  expect(await claimTime(notice)).toBeNull();
  expect(
    await database.notification.count({
      where: { taskId: task.id, type: "BLOCKED" },
    }),
  ).toBe(0);
});

test("Still on it and Done reject a supplied reason without claiming the nudge", async () => {
  const task = await staleTask();
  const notice = await nudge(task);
  for (const action of ["STILL_ON_IT", "DONE"] as const) {
    const signed = token(task, notice, action);
    await rejectUnchanged(
      task,
      notice,
      () =>
        applyPushAction(
          database,
          signed,
          secret,
          clock,
          "An unexpected reason.",
        ),
      "INVALID_INPUT",
    );
  }
  expect(await claimTime(notice)).toBeNull();
});

test("different signed buttons and repeated submissions share one atomic notification claim", async () => {
  const task = await staleTask();
  const notice = await nudge(task);
  const still = token(task, notice, "STILL_ON_IT");
  const done = token(task, notice, "DONE");
  const settled = await Promise.allSettled(
    [still, done, done].map((value) =>
      applyPushAction(database, value, secret, clock),
    ),
  );
  const winner = settled.findIndex(({ status }) => status === "fulfilled");
  expect(settled.filter(({ status }) => status === "fulfilled")).toHaveLength(
    1,
  );
  for (const result of settled)
    if (result.status === "rejected")
      expect(result.reason).toMatchObject({ code: "CONFLICT" });
  expect(await claimTime(notice)).toEqual(instant);
  expect(await activity(task.id)).toHaveLength(1);
  expect(
    await database.task.findUniqueOrThrow({
      where: { id: task.id },
      select: { status: true },
    }),
  ).toEqual({ status: winner === 0 ? "IN_PROGRESS" : "DONE" });
});

test("rejects forged, expired and wrong-notification tokens without claiming the valid one", async () => {
  const task = await staleTask();
  const notice = await nudge(task);
  const valid = token(task, notice, "DONE");
  const tampered = (valid.startsWith("A") ? "B" : "A") + valid.slice(1);
  const missingToken = token(task, notice, "DONE", clock, {
    notificationId: "missing-fixture-notification",
  });
  for (const [value, when] of [
    [tampered, clock],
    [valid, expires],
    [missingToken, clock],
  ] as const) {
    await rejectUnchanged(
      task,
      notice,
      () => applyPushAction(database, value, secret, when),
      "FORBIDDEN",
    );
  }
  await applyPushAction(database, valid, secret, clock);
  expect(await claimTime(notice)).toEqual(instant);
});

test.each([
  {
    changed: "recent activity",
    data: { lastActivityAt: instant },
    code: "CONFLICT",
  },
  { changed: "paused work", data: { status: "TODO" }, code: "CONFLICT" },
  {
    changed: "no longer accepted",
    data: { acceptance: "DECLINED" },
    code: "CONFLICT",
  },
] as const)("rejects a button after $changed", async ({ data, code }) => {
  const task = await staleTask();
  const notice = await nudge(task);
  const signed = token(task, notice, "DONE");
  const current = await database.task.update({ where: { id: task.id }, data });
  await rejectUnchanged(
    current,
    notice,
    () => applyPushAction(database, signed, secret, clock),
    code,
  );
});

test("a button cannot follow the task to a new owner or authorize an inactive recipient", async () => {
  const task = await staleTask();
  const notice = await nudge(task);
  const signed = token(task, notice, "STILL_ON_IT");
  const reassigned = await database.task.update({
    where: { id: task.id },
    data: { ownerId: actors.outsider.id },
  });
  await rejectUnchanged(
    reassigned,
    notice,
    () => applyPushAction(database, signed, secret, clock),
    "FORBIDDEN",
  );
  const newNotice = await nudge(reassigned);
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  await rejectUnchanged(
    reassigned,
    newNotice,
    () =>
      applyPushAction(
        database,
        token(reassigned, newNotice, "STILL_ON_IT"),
        secret,
        clock,
      ),
    "FORBIDDEN",
  );
});

test("a personal task accepts its owner's action and denies an otherwise signed action for management", async () => {
  const task = await staleTask({
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    isPrivate: true,
  });
  const otherNotice = await nudge(task, actors.manager.id);
  await rejectUnchanged(
    task,
    otherNotice,
    () =>
      applyPushAction(
        database,
        token(task, otherNotice, "DONE"),
        secret,
        clock,
      ),
    "NOT_FOUND",
  );
  const ownerNotice = await nudge(task);
  await applyPushAction(
    database,
    token(task, ownerNotice, "DONE"),
    secret,
    clock,
  );
  expect(await claimTime(ownerNotice)).toEqual(instant);
  expect(await activity(task.id)).toMatchObject([
    { type: "STATUS_CHANGED", actorId: actors.owner.id },
  ]);
  expect(
    await database.notification.count({
      where: { taskId: task.id, type: "TASK_DONE" },
    }),
  ).toBe(0);
});

test("the usual lifecycle validation can reject Done without spending the action", async () => {
  const missingDueDate = await staleTask({ dueDate: null });
  const notice = await nudge(missingDueDate);
  const signed = token(missingDueDate, notice, "DONE");
  await rejectUnchanged(
    missingDueDate,
    notice,
    () => applyPushAction(database, signed, secret, clock),
    "INVALID_INPUT",
  );
  await database.task.update({
    where: { id: missingDueDate.id },
    data: { dueDate: calendarDateToStorage("2026-10-29") },
  });
  await applyPushAction(database, signed, secret, clock);
  expect(await claimTime(notice)).toEqual(instant);
});

test("a lifecycle failure rolls back the claim and the task write so the same button can retry", async () => {
  const task = await staleTask();
  const notice = await nudge(task);
  const signed = token(task, notice, "DONE");
  const failsAudit = fixtures.wrappedTransactions(
    (transaction) =>
      new Proxy(transaction, {
        get(target, property, receiver) {
          if (property === "activity") {
            return new Proxy(target.activity, {
              get(delegate, method, activityReceiver) {
                if (method === "createMany")
                  return async () => {
                    throw new Error("Synthetic lifecycle audit failure.");
                  };
                return Reflect.get(delegate, method, activityReceiver);
              },
            });
          }
          return Reflect.get(target, property, receiver);
        },
      }),
  );
  await rejectUnchanged(
    task,
    notice,
    () => applyPushAction(failsAudit, signed, secret, clock),
    "UNAVAILABLE",
  );
  await applyPushAction(database, signed, secret, clock);
  expect(await claimTime(notice)).toEqual(instant);
  expect(await activity(task.id)).toHaveLength(1);
});
