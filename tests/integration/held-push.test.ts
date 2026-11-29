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
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";
import {
  deliverHeldPush,
  type HeldPushTransport,
} from "../../src/server/jobs/held-push";
import {
  before,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("held-push");
const { database, fixtureTask, prefix } = fixtures;
const scope = { startsWith: prefix };
const runs = { runKey: { startsWith: `heldPush:${prefix}` } };
const date = "2026-10-28";
const defaultOptions = {
  now: instant,
  date,
  workingDay: true,
  defaultQuietStart: "19:00",
  defaultQuietEnd: "07:00",
};
let actors: TaskActors;
let sequence = 0;

function scopedDatabase(afterCandidates?: () => Promise<unknown>) {
  const notification = new Proxy(database.notification, {
    get(delegate, property, receiver) {
      if (property === "findMany") {
        return async (args: Prisma.NotificationFindManyArgs) => {
          const rows = await delegate.findMany({
            ...args,
            where: { AND: [args.where ?? {}, { id: scope }] },
          });
          await afterCandidates?.();
          return rows;
        };
      }
      return Reflect.get(delegate, property, receiver);
    },
  });
  return {
    ...fixtures.wrappedTransactions((transaction) => transaction),
    jobRun: database.jobRun,
    notification,
  };
}

async function notice(
  taskId: string | null,
  overrides: Partial<Prisma.NotificationUncheckedCreateInput> = {},
) {
  const id = `${prefix}-notice-${++sequence}`;
  return database.notification.create({
    data: {
      id,
      dedupeKey: id,
      taskId,
      actorId: actors.creator.id,
      userId: actors.owner.id,
      type: "BLOCKED",
      createdAt: before,
      pushHeldAt: before,
      ...overrides,
    },
  });
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.jobRun.deleteMany({ where: runs });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("send held overdue reminders only while the recorded deadline is still overdue", async () => {
  const deadline = "2026-10-26";
  const overdue = await fixtureTask({
    dueDate: calendarDateToStorage(deadline),
  });
  const completed = await fixtureTask({
    status: "DONE",
    dueDate: overdue.dueDate,
  });
  const moved = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-30"),
  });
  const laterToday = await fixtureTask({
    dueDate: calendarDateToStorage(date),
    dueTime: "20:00",
  });
  const selfOwned = await fixtureTask({
    dueDate: overdue.dueDate,
    ownerId: actors.requester.id,
  });
  const options = {
    userId: actors.requester.id,
    actorId: null,
    type: "OVERDUE_REQUESTER",
    data: { dueDate: deadline },
  };
  const due = await notice(overdue.id, options);
  const invalid = [
    await notice(completed.id, options),
    await notice(moved.id, options),
    await notice(laterToday.id, { ...options, data: { dueDate: date } }),
    await notice(selfOwned.id, options),
    await notice(overdue.id, { ...options, data: [] }),
    await notice(overdue.id, {
      ...options,
      type: "ESCALATED",
      userId: actors.manager.id,
    }),
  ];
  const transport = vi.fn<HeldPushTransport>().mockResolvedValue("delivered");
  await expect(
    deliverHeldPush(scopedDatabase(), { ...defaultOptions, transport }),
  ).resolves.toMatchObject({
    delivered: 1,
    retired: invalid.length,
    failed: 0,
  });
  expect(transport).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ notificationId: due.id }),
  );
});

test("held request reminders stop after an answer or a new handoff", async () => {
  const pending = await fixtureTask({ acceptance: "PENDING", dueDate: null });
  const reassigned = await fixtureTask({
    acceptance: "PENDING",
    dueDate: null,
  });
  const answered = await fixtureTask();
  await database.activity.create({
    data: {
      taskId: reassigned.id,
      type: "OWNER_CHANGED",
      data: { action: "REASSIGN" },
      createdAt: deadlineInstant(date, "09:30"),
    },
  });
  const options = {
    userId: actors.requester.id,
    actorId: null,
    type: "REQUEST_NO_RESPONSE",
  };
  const eligible = await notice(pending.id, options);
  await notice(reassigned.id, options);
  await notice(answered.id, options);
  const transport = vi.fn<HeldPushTransport>().mockResolvedValue("delivered");
  await expect(
    deliverHeldPush(scopedDatabase(), { ...defaultOptions, transport }),
  ).resolves.toMatchObject({
    delivered: 1,
    retired: 2,
    failed: 0,
  });
  expect(transport).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ notificationId: eligible.id }),
  );
});

test("held stale nudges only deliver for the current period to the active owner", async () => {
  const task = await fixtureTask({ status: "IN_PROGRESS" });
  const privateTask = await fixtureTask({
    status: "IN_PROGRESS",
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
  });
  const updated = await fixtureTask({ status: "IN_PROGRESS" });
  const closed = await fixtureTask({ status: "DONE", completedAt: instant });
  const inactive = await fixtureTask({
    status: "IN_PROGRESS",
    ownerId: actors.outsider.id,
  });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  const makeNudge = (
    target: typeof task,
    overrides: Partial<Prisma.NotificationUncheckedCreateInput> = {},
  ) =>
    notice(target.id, {
      type: "STALE_NUDGE",
      actorId: null,
      data: { lastActivityAt: target.lastActivityAt.toISOString() },
      ...overrides,
    });
  const [shared, personal, ...retired] = await Promise.all([
    makeNudge(task),
    makeNudge(privateTask),
    makeNudge(privateTask, { userId: actors.manager.id }),
    makeNudge(task, { userId: actors.requester.id }),
    makeNudge(task, { userId: actors.requester.id, type: "STALE_REQUESTER" }),
    makeNudge(task, { actorId: actors.creator.id }),
    makeNudge(updated),
    makeNudge(closed),
    makeNudge(inactive, { userId: actors.outsider.id }),
  ]);
  const transport = vi.fn<HeldPushTransport>().mockResolvedValue("delivered");
  const scheduler = scopedDatabase(() =>
    database.task.update({
      where: { id: updated.id },
      data: { lastActivityAt: instant },
    }),
  );
  await expect(
    deliverHeldPush(scheduler, { ...defaultOptions, transport }),
  ).resolves.toEqual({
    delivered: 1,
    retired: retired.length - 1,
    failed: 0,
    unrecordedFailures: 0,
  });
  expect(
    new Set(transport.mock.calls.map(([{ notificationId }]) => notificationId)),
  ).toEqual(new Set([shared.id, personal.id]));
});

test("concurrent and repeated ticks send one explicitly held notification", async () => {
  const task = await fixtureTask();
  const held = await notice(task.id);
  const legacy = await notice(task.id, { pushHeldAt: null });
  const future = await notice(task.id, {
    pushHeldAt: deadlineInstant(date, "10:05"),
  });
  const transport = vi.fn<HeldPushTransport>().mockResolvedValue("delivered");
  const bothSelected = Promise.withResolvers<void>();
  let arrivals = 0;
  const scheduler = scopedDatabase(async () => {
    if (++arrivals === 2) bothSelected.resolve();
    await bothSelected.promise;
  });
  const options = { ...defaultOptions, transport };
  const ticks = await Promise.all([
    deliverHeldPush(scheduler, options),
    deliverHeldPush(scheduler, options),
  ]);
  expect(ticks.map(({ delivered }) => delivered).sort()).toEqual([0, 1]);
  expect(
    ticks.every(({ failed, retired }) => failed === 0 && retired === 0),
  ).toBe(true);
  await expect(deliverHeldPush(scheduler, options)).resolves.toEqual({
    delivered: 0,
    retired: 0,
    failed: 0,
    unrecordedFailures: 0,
  });
  expect(transport).toHaveBeenCalledExactlyOnceWith({
    notificationId: held.id,
    userId: held.userId,
    runKey: `heldPush:${held.id}`,
  });
  expect(await database.jobRun.findMany({ where: runs })).toEqual([
    expect.objectContaining({
      job: "deliverHeldPush",
      runKey: `heldPush:${held.id}`,
      startedAt: instant,
      finishedAt: instant,
      ok: true,
      details: { state: "delivered" },
    }),
  ]);
  expect(
    await database.notification.findUnique({ where: { id: held.id } }),
  ).toMatchObject({
    pushHeldAt: null,
    pushedAt: instant,
  });
  expect(
    await database.notification.findUnique({ where: { id: legacy.id } }),
  ).toEqual(legacy);
  expect(
    await database.notification.findUnique({ where: { id: future.id } }),
  ).toEqual(future);
});

test("only opens held delivery outside the recipient's quiet hours on workdays with a transport", async () => {
  await database.user.update({
    where: { id: actors.owner.id },
    data: { quietStart: "09:00", quietEnd: "13:30" },
  });
  await database.user.update({
    where: { id: actors.creator.id },
    data: { quietStart: "malformed", quietEnd: "malformed" },
  });
  const task = await fixtureTask();
  const personal = await notice(task.id);
  const fallback = await notice(task.id, {
    userId: actors.creator.id,
    actorId: actors.requester.id,
  });
  const transport = vi.fn<HeldPushTransport>().mockResolvedValue("delivered");
  const options = {
    ...defaultOptions,
    defaultQuietStart: "09:00",
    defaultQuietEnd: "12:30",
    transport,
  };
  const at = (time: string) => ({
    ...options,
    now: deadlineInstant(date, time),
  });
  const scheduler = scopedDatabase();
  await deliverHeldPush(scheduler, at("12:29"));
  await deliverHeldPush(scheduler, { ...at("13:30"), workingDay: false });
  await deliverHeldPush(scheduler, { ...at("13:30"), transport: undefined });
  expect(transport).not.toHaveBeenCalled();
  expect(await database.jobRun.count({ where: runs })).toBe(0);

  await expect(deliverHeldPush(scheduler, at("12:30"))).resolves.toMatchObject({
    delivered: 1,
  });
  await expect(deliverHeldPush(scheduler, at("13:30"))).resolves.toMatchObject({
    delivered: 1,
  });
  expect(
    transport.mock.calls.map(([{ notificationId }]) => notificationId),
  ).toEqual([fallback.id, personal.id]);
});

test("retires held notifications with stale recipient scope, opt-out, or no current visible task", async () => {
  const sharedTask = await fixtureTask();
  const pendingTask = await fixtureTask({
    acceptance: "PENDING",
    dueDate: null,
  });
  const changedTask = await fixtureTask({ ownerId: actors.requester.id });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { notificationPrefs: { BLOCKED: { push: false } } },
  });
  await database.user.update({
    where: { id: actors.reviewer.id },
    data: { active: false },
  });
  const retired = await Promise.all([
    notice(sharedTask.id, { readAt: before }),
    notice(sharedTask.id, { userId: actors.outsider.id }),
    notice(sharedTask.id, { userId: actors.reviewer.id }),
    notice(sharedTask.id, { actorId: actors.owner.id }),
    notice(pendingTask.id, {
      type: "REQUEST_RECEIVED",
      userId: actors.requester.id,
    }),
    notice(changedTask.id),
    notice(null),
    notice(null, { type: "DAILY_DIGEST" }),
  ]);
  const transport = vi.fn<HeldPushTransport>().mockResolvedValue("delivered");
  const scheduler = scopedDatabase(async () => {
    await database.task.update({
      where: { id: changedTask.id },
      data: {
        isPrivate: true,
        creatorId: actors.requester.id,
        requesterId: actors.requester.id,
      },
    });
  });
  const options = { ...defaultOptions, transport };
  await expect(deliverHeldPush(scheduler, options)).resolves.toEqual({
    delivered: 0,
    retired: retired.length - 1,
    failed: 0,
    unrecordedFailures: 0,
  });
  expect(transport).not.toHaveBeenCalled();
  expect(
    await database.jobRun.count({
      where: { ...runs, ok: true, details: { equals: { state: "retired" } } },
    }),
  ).toBe(retired.length - 1);
  expect(
    await database.notification.count({
      where: {
        id: { in: retired.map(({ id }) => id) },
        pushHeldAt: null,
        pushedAt: null,
      },
    }),
  ).toBe(retired.length);
});

test("records a safe terminal failure after an ambiguous send and continues the queue", async () => {
  const task = await fixtureTask();
  const first = await notice(task.id, {
    pushHeldAt: deadlineInstant(date, "08:00"),
  });
  const second = await notice(task.id, {
    pushHeldAt: deadlineInstant(date, "08:05"),
  });
  const transport = vi
    .fn<HeldPushTransport>()
    .mockRejectedValueOnce(new Error("private adapter diagnostics"))
    .mockResolvedValueOnce("retired");
  const scheduler = scopedDatabase();
  const options = { ...defaultOptions, transport };
  await expect(deliverHeldPush(scheduler, options)).resolves.toEqual({
    delivered: 0,
    retired: 1,
    failed: 1,
    unrecordedFailures: 0,
  });
  await database.notification.update({
    where: { id: first.id },
    data: { pushHeldAt: before },
  });
  await expect(deliverHeldPush(scheduler, options)).resolves.toEqual({
    delivered: 0,
    retired: 0,
    failed: 0,
    unrecordedFailures: 0,
  });
  expect(transport).toHaveBeenCalledTimes(2);
  expect(
    await Promise.all(
      [first, second].map(({ id }) =>
        database.jobRun.findUnique({ where: { runKey: `heldPush:${id}` } }),
      ),
    ),
  ).toEqual([
    expect.objectContaining({
      runKey: `heldPush:${first.id}`,
      ok: false,
      details: { state: "failed" },
    }),
    expect.objectContaining({
      runKey: `heldPush:${second.id}`,
      ok: true,
      details: { state: "retired" },
    }),
  ]);
  expect(
    await database.notification.count({
      where: {
        id: { in: [first.id, second.id] },
        pushHeldAt: null,
        pushedAt: null,
      },
    }),
  ).toBe(2);
});

test("a rejected claim leaves the notice available for the next tick", async () => {
  const task = await fixtureTask();
  const held = await notice(task.id);
  const transport = vi.fn<HeldPushTransport>().mockResolvedValue("delivered");
  let transactions = 0;
  const scheduler = {
    ...scopedDatabase(),
    ...fixtures.wrappedTransactions((transaction) => {
      if (++transactions === 1) throw new Error("temporary claim failure");
      return transaction;
    }),
  };
  const options = { ...defaultOptions, transport };

  await expect(deliverHeldPush(scheduler, options)).resolves.toEqual({
    delivered: 0,
    retired: 0,
    failed: 1,
    unrecordedFailures: 1,
  });
  expect(transport).not.toHaveBeenCalled();
  expect(await database.jobRun.count({ where: runs })).toBe(0);
  expect(
    await database.notification.findUnique({ where: { id: held.id } }),
  ).toEqual(held);

  await expect(deliverHeldPush(scheduler, options)).resolves.toEqual({
    delivered: 1,
    retired: 0,
    failed: 0,
    unrecordedFailures: 0,
  });
  expect(transport).toHaveBeenCalledTimes(1);
});

test("a failed completion leaves one unfinished durable report and does not send again", async () => {
  const task = await fixtureTask();
  const held = await notice(task.id);
  const transport = vi.fn<HeldPushTransport>().mockResolvedValue("delivered");
  let transactions = 0;
  const scheduler = {
    ...scopedDatabase(),
    ...fixtures.wrappedTransactions((transaction) => {
      if (++transactions === 2) throw new Error("temporary completion failure");
      return transaction;
    }),
  };
  const options = { ...defaultOptions, transport };

  await expect(deliverHeldPush(scheduler, options)).resolves.toEqual({
    delivered: 0,
    retired: 0,
    failed: 1,
    unrecordedFailures: 0,
  });
  expect(await database.jobRun.findMany({ where: runs })).toEqual([
    expect.objectContaining({
      runKey: `heldPush:${held.id}`,
      ok: null,
      finishedAt: null,
    }),
  ]);
  await deliverHeldPush(scheduler, options);
  expect(transport).toHaveBeenCalledTimes(1);
});

test("a lost claim response with a durable JobRun needs no second failure record", async () => {
  const task = await fixtureTask();
  const held = await notice(task.id);
  const transport = vi.fn<HeldPushTransport>().mockResolvedValue("delivered");
  const scheduler = scopedDatabase();
  // Preserve the callback overload used by the job and fail only after commit.
  const $transaction = (async <T>(
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
    options?: Parameters<typeof scheduler.$transaction>[1],
  ): Promise<T> => {
    await scheduler.$transaction(work, options);
    throw new Error("lost claim response");
  }) as typeof scheduler.$transaction;

  await expect(
    deliverHeldPush(
      { ...scheduler, $transaction },
      { ...defaultOptions, transport },
    ),
  ).resolves.toEqual({
    delivered: 0,
    retired: 0,
    failed: 1,
    unrecordedFailures: 0,
  });
  expect(await database.jobRun.findMany({ where: runs })).toEqual([
    expect.objectContaining({
      runKey: `heldPush:${held.id}`,
      ok: null,
      finishedAt: null,
    }),
  ]);
  expect(transport).not.toHaveBeenCalled();
});
