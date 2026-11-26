import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";
import { runMorningReminder } from "../../src/server/jobs/morning-reminders";
import type { TaskDatabase } from "../../src/server/services/task-transaction";
import { taskFixtures, type TaskActors } from "../helpers/task-fixtures";

const fixtures = taskFixtures("stale-reminders");
const { database, prefix } = fixtures;
const today = "2026-10-28";
const dates = [
  today,
  "2026-10-29",
  "2026-10-30",
  "2026-10-31",
  "2026-11-01",
  "2026-11-02",
  "2026-11-08",
];
const runKeys = dates.map((date) => `stale:${date}`);
const taskIds = new Set<string>();
let actors: TaskActors;
let ownsRuns = false;

// Retain the job's real candidate/calendar predicates and its canonical keys.
function scope(
  transaction: Prisma.TransactionClient,
): Prisma.TransactionClient {
  return new Proxy(transaction, {
    get(target, property, receiver) {
      if (property === "task")
        return new Proxy(target.task, {
          get(model, operation, modelReceiver) {
            if (operation === "findMany")
              return (args: Prisma.TaskFindManyArgs) =>
                model.findMany({
                  ...args,
                  where: {
                    AND: [args.where ?? {}, { id: { startsWith: prefix } }],
                  },
                });
            return Reflect.get(model, operation, modelReceiver);
          },
        });
      if (property === "holiday")
        return new Proxy(target.holiday, {
          get(model, operation, modelReceiver) {
            if (operation === "findMany")
              return (args: Prisma.HolidayFindManyArgs) =>
                model.findMany({
                  ...args,
                  where: { AND: [args.where ?? {}, { nameEn: prefix }] },
                });
            return Reflect.get(model, operation, modelReceiver);
          },
        });
      return Reflect.get(target, property, receiver);
    },
  });
}
const scheduler = fixtures.wrappedTransactions(scope);
function day(date = today, time = "10:00") {
  return { date, now: deadlineInstant(date, time), workingDay: true };
}
function run(
  date = today,
  queuePush = true,
  source: TaskDatabase = scheduler,
  time = "10:00",
) {
  return runMorningReminder(source, "stale", day(date, time), { queuePush });
}
async function task(data: Partial<Prisma.TaskUncheckedCreateInput> = {}) {
  const item = await fixtures.fixtureTask({
    status: "IN_PROGRESS",
    createdAt: deadlineInstant("2026-10-01", "10:00"),
    lastActivityAt: deadlineInstant("2026-10-25", "10:00"),
    ...data,
  });
  taskIds.add(item.id);
  return item;
}
function notices() {
  return database.notification.findMany({
    where: { taskId: { in: [...taskIds] } },
    orderBy: [{ createdAt: "asc" }, { dedupeKey: "asc" }],
  });
}
function nudges() {
  return database.activity.findMany({
    where: { taskId: { in: [...taskIds] }, type: "STALE_NUDGED" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}
async function holiday(date: string) {
  const value = calendarDateToStorage(date);
  if (await database.holiday.findUnique({ where: { date: value } }))
    throw new Error(
      "The stale fixture holiday already exists; refusing to overwrite it.",
    );
  await database.holiday.create({
    data: { date: value, nameEn: prefix, nameAr: prefix },
  });
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  ownsRuns = false;
  taskIds.clear();
  if (await database.jobRun.count({ where: { runKey: { in: runKeys } } }))
    throw new Error(
      "The stale fixture run keys already exist; refusing to overwrite them.",
    );
  ownsRuns = true;
  actors = await fixtures.createActors();
});
afterEach(async () => {
  if (ownsRuns)
    await database.jobRun.deleteMany({ where: { runKey: { in: runKeys } } });
  await database.holiday.deleteMany({ where: { nameEn: prefix } });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("the owner threshold is three working days and the requester threshold is five", async () => {
  const recent = await task({
    lastActivityAt: deadlineInstant("2026-10-26", "10:00"),
  });
  const ownerBoundary = await task();
  const requestBoundary = await task({
    lastActivityAt: deadlineInstant("2026-10-21", "10:00"),
  });
  const originals = await database.task.findMany({
    where: { id: { in: [...taskIds] } },
  });
  expect(await run()).toMatchObject({
    runKey: `stale:${today}`,
    recorded: true,
    notices: 3,
    waiting: 0,
    escalations: 0,
  });
  const stored = await notices();
  expect(
    stored
      .filter(({ type }) => type === "STALE_NUDGE")
      .map(({ taskId }) => taskId)
      .sort(),
  ).toEqual([ownerBoundary.id, requestBoundary.id].sort());
  expect(
    stored
      .filter(({ type }) => type === "STALE_REQUESTER")
      .map(({ taskId }) => taskId),
  ).toEqual([requestBoundary.id]);
  expect(stored.some(({ taskId }) => taskId === recent.id)).toBe(false);
  for (const notice of stored) {
    const original = originals.find(({ id }) => id === notice.taskId);
    expect(notice).toMatchObject({
      actorId: null,
      createdAt: day().now,
      data: { lastActivityAt: original?.lastActivityAt.toISOString() },
      pushedAt: null,
    });
    expect(notice.pushHeldAt).toEqual(
      notice.type === "STALE_NUDGE" ? day().now : null,
    );
    expect(notice.userId).toBe(
      notice.type === "STALE_NUDGE" ? actors.owner.id : actors.requester.id,
    );
  }
  expect((await nudges()).map(({ taskId }) => taskId).sort()).toEqual(
    [ownerBoundary.id, requestBoundary.id].sort(),
  );
  expect(
    await database.task.findMany({ where: { id: { in: [...taskIds] } } }),
  ).toEqual(originals);
});

test("a private owner nudge queues without requester notices or scheduler/admin count signals", async () => {
  const own = await task({
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    lastActivityAt: deadlineInstant("2026-10-21", "10:00"),
  });
  expect(await run()).toEqual({
    runKey: `stale:${today}`,
    recorded: true,
    notices: 0,
    waiting: 0,
    escalations: 0,
  });
  const stored = await notices();
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({
    type: "STALE_NUDGE",
    taskId: own.id,
    userId: actors.owner.id,
    data: { lastActivityAt: own.lastActivityAt.toISOString() },
    pushHeldAt: day().now,
  });
  expect(await nudges()).toEqual([
    expect.objectContaining({
      actorId: null,
      taskId: own.id,
      data: { lastActivityAt: own.lastActivityAt.toISOString() },
      createdAt: day().now,
    }),
  ]);
  const checkpoint = await database.jobRun.findUniqueOrThrow({
    where: { runKey: `stale:${today}` },
  });
  expect(checkpoint.details).toEqual({
    notices: 0,
    waiting: 0,
    escalations: 0,
  });
});

test("without a configured transport there is no owner queue, audit or historical backlog", async () => {
  await task({ lastActivityAt: deadlineInstant("2026-10-21", "10:00") });
  expect(await run(today, false)).toMatchObject({ notices: 1 });
  expect(await nudges()).toEqual([]);
  expect(
    (await notices()).map(({ type, pushHeldAt }) => ({ type, pushHeldAt })),
  ).toEqual([{ type: "STALE_REQUESTER", pushHeldAt: null }]);
  expect(await run("2026-10-29", false)).toMatchObject({ notices: 0 });
  expect(await run("2026-11-01", true)).toMatchObject({ notices: 1 });
  const queued = (await notices()).filter(({ type }) => type === "STALE_NUDGE");
  expect(queued).toHaveLength(1);
  expect(queued[0]).toMatchObject({
    createdAt: day("2026-11-01").now,
    pushHeldAt: day("2026-11-01").now,
  });
  expect(await nudges()).toHaveLength(1);
});

test("concurrent ticks and next-day retries queue and audit only once per stale period", async () => {
  const item = await task({
    lastActivityAt: deadlineInstant("2026-10-21", "10:00"),
  });
  const results = await Promise.all(Array.from({ length: 4 }, () => run()));
  expect(results.filter((result) => result?.recorded)).toHaveLength(1);
  const stored = await notices();
  expect(stored).toHaveLength(2);
  const history = await nudges();
  expect(history).toHaveLength(1);
  expect(await run("2026-10-29")).toMatchObject({ recorded: true, notices: 0 });
  expect(await notices()).toEqual(stored);
  expect(await nudges()).toEqual(history);

  await database.task.update({
    where: { id: item.id },
    data: { lastActivityAt: day().now },
  });
  expect(await run("2026-11-01")).toMatchObject({ notices: 0 });
  expect(await run("2026-11-02")).toMatchObject({ notices: 1 });
  expect(await run("2026-11-08")).toMatchObject({ notices: 1 });
  expect(await notices()).toHaveLength(4);
  expect((await nudges()).map(({ data }) => data)).toEqual([
    { lastActivityAt: item.lastActivityAt.toISOString() },
    { lastActivityAt: day().now.toISOString() },
  ]);
});

test("the daily gate and stale age respect Friday, Saturday and table holidays", async () => {
  await task();
  expect(await run(today, true, scheduler, "06:59")).toBeNull();
  expect(await run("2026-10-30")).toBeNull();
  expect(await run("2026-10-31")).toBeNull();
  await holiday("2026-10-27");
  expect(await run()).toMatchObject({ notices: 0 });
  expect(await run("2026-10-29", true, scheduler, "07:00")).toMatchObject({
    notices: 1,
  });
  await holiday("2026-11-01");
  expect(await run("2026-11-01")).toBeNull();
});

test("fresh settings can change both thresholds without changing stale-period identity", async () => {
  const item = await task({
    lastActivityAt: deadlineInstant("2026-10-26", "10:00"),
  });
  await fixtures.withSetting("stale.nudgeOwnerAfterWD", 2, async () => {
    await fixtures.withSetting("stale.notifyRequesterAfterWD", 2, async () => {
      expect(await run()).toMatchObject({ notices: 2 });
    });
  });
  expect((await notices()).map(({ data }) => data)).toEqual([
    { lastActivityAt: item.lastActivityAt.toISOString() },
    { lastActivityAt: item.lastActivityAt.toISOString() },
  ]);
  expect(await run("2026-10-29")).toMatchObject({ notices: 0 });
});

test("zero-day thresholds work while invalid threshold settings use safe defaults", async () => {
  await task({ lastActivityAt: day().now });
  await fixtures.withSetting("stale.nudgeOwnerAfterWD", 0, async () => {
    await fixtures.withSetting("stale.notifyRequesterAfterWD", 0, async () => {
      expect(await run()).toMatchObject({ notices: 2 });
    });
  });
  await fixtures.withSetting("stale.nudgeOwnerAfterWD", -1, async () => {
    await fixtures.withSetting(
      "stale.notifyRequesterAfterWD",
      "invalid",
      async () => {
        expect(await run("2026-10-29")).toMatchObject({ notices: 0 });
      },
    );
  });
});

test("only active eligible recipients on accepted In Progress work receive notices", async () => {
  await task({ status: "TODO" });
  await task({ status: "IN_REVIEW" });
  await task({ status: "DONE" });
  await task({ status: "DROPPED" });
  await task({ acceptance: "PENDING" });
  await task({ acceptance: "DECLINED" });
  await task({ lastActivityAt: day("2026-10-29").now });
  await task({ createdAt: day("2026-10-29").now });
  await task({
    ownerId: actors.outsider.id,
    requesterId: actors.outsider.id,
    lastActivityAt: deadlineInstant("2026-10-21", "10:00"),
  });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  expect(await run()).toMatchObject({ notices: 0 });
  expect(await notices()).toEqual([]);
  expect(await nudges()).toEqual([]);
});

test("shared self-requesters receive the documented requester notice and inactive requesters do not", async () => {
  const own = await task({
    requesterId: actors.owner.id,
    lastActivityAt: deadlineInstant("2026-10-21", "10:00"),
  });
  await task({
    requesterId: actors.outsider.id,
    lastActivityAt: own.lastActivityAt,
  });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  expect(await run(today, false)).toMatchObject({ notices: 1 });
  expect(await notices()).toEqual([
    expect.objectContaining({
      taskId: own.id,
      userId: actors.owner.id,
      type: "STALE_REQUESTER",
    }),
  ]);
});

test.each(["notification", "activity"] as const)(
  "a failed %s write rolls back queue, audit and checkpoint, then a clean retry succeeds",
  async (delegate) => {
    await task({ lastActivityAt: deadlineInstant("2026-10-21", "10:00") });
    const broken = fixtures.wrappedTransactions(
      (transaction) =>
        new Proxy(scope(transaction), {
          get(target, property, receiver) {
            if (property === delegate)
              return new Proxy(target[property], {
                get(model, operation, modelReceiver) {
                  if (operation === "createMany")
                    return () => {
                      throw new Error("Synthetic stale write failure");
                    };
                  return Reflect.get(model, operation, modelReceiver);
                },
              });
            return Reflect.get(target, property, receiver);
          },
        }),
    );
    await expect(run(today, true, broken)).rejects.toMatchObject({
      code: "UNAVAILABLE",
    });
    expect(await notices()).toEqual([]);
    expect(await nudges()).toEqual([]);
    expect(
      await database.jobRun.findUnique({ where: { runKey: `stale:${today}` } }),
    ).toBeNull();
    expect(await run()).toMatchObject({ recorded: true, notices: 2 });
    expect(await nudges()).toHaveLength(1);
  },
);
