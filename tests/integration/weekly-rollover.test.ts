import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import { failureSummaryNotificationKeyPrefix } from "../../src/lib/notifications";
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";
import { weeklySummaryNotificationPrefix } from "../../src/lib/weekly-summary";
import { runJobsTick } from "../../src/server/jobs/tick";
import { weeklySummaryWindow } from "../../src/server/jobs/weekly-summary";
import { getDigestContent } from "../../src/server/services/digest-content";
import { getTask } from "../../src/server/services/tasks";
import { taskFixtures } from "../helpers/task-fixtures";

const fixtures = taskFixtures("weekly-rollover");
const { activity, database, fixtureTask, prefix } = fixtures;
const weekEnd = "2026-11-12";
const friday = "2026-11-13";
const saturday = "2026-11-14";
const sunday = "2026-11-15";
const nextWeekEnd = "2026-11-19";
const nextFriday = "2026-11-20";
const firstKey = `rollover:${weekEnd}`;
const secondKey = `rollover:${nextWeekEnd}`;
const testTimes = [
  deadlineInstant(weekEnd, "06:55"),
  deadlineInstant(friday, "00:00"),
  deadlineInstant(friday, "00:05"),
  deadlineInstant(friday, "00:10"),
  deadlineInstant(friday, "22:00"),
  deadlineInstant(saturday, "00:05"),
  deadlineInstant(sunday, "00:05"),
  deadlineInstant(nextFriday, "00:05"),
];
const summaryWeeks = [
  ...new Set(testTimes.map((time) => weeklySummaryWindow(time).weekStart)),
];
const summaryDates = summaryWeeks.map(calendarDateToStorage);
const summaryNotices = {
  OR: summaryWeeks.map((week) => ({
    dedupeKey: {
      startsWith: `${weeklySummaryNotificationPrefix}${prefix}`,
      endsWith: `:${week}`,
    },
  })),
};
const runKeys = [
  firstKey,
  secondKey,
  `recur:${weekEnd}`,
  `recur:${friday}`,
  ...summaryWeeks.map((week) => `summary:${week}`),
  ...testTimes.map((time) => `heartbeat:${time.toISOString()}`),
];
const taskScope = { id: { startsWith: prefix } };
let ownsRunKeys = false;

function scopedUsers(user: Prisma.TransactionClient["user"]) {
  return new Proxy(user, {
    get(target, field, receiver) {
      if (field === "findMany") {
        return (args: Prisma.UserFindManyArgs) =>
          target.findMany({
            ...args,
            where: { AND: [args.where ?? {}, taskScope] },
          });
      }
      return Reflect.get(target, field, receiver);
    },
  });
}

function scheduler(failAudit = false) {
  const transactionClient = fixtures.wrappedTransactions(
    (transaction) =>
      new Proxy(transaction, {
        get(target, field, receiver) {
          if (field === "user") return scopedUsers(target.user);
          if (field === "task")
            return new Proxy(target.task, {
              get(task, operation, taskReceiver) {
                if (operation === "updateManyAndReturn") {
                  return (args: Prisma.TaskUpdateManyAndReturnArgs) =>
                    task.updateManyAndReturn({
                      ...args,
                      where: { AND: [args.where ?? {}, taskScope] },
                    });
                }
                return Reflect.get(task, operation, taskReceiver);
              },
            });
          if (field === "activity" && failAudit)
            return new Proxy(target.activity, {
              get(delegate, operation, activityReceiver) {
                if (operation === "createMany")
                  return () =>
                    Promise.reject(new Error("Synthetic audit failure"));
                return Reflect.get(delegate, operation, activityReceiver);
              },
            });
          return Reflect.get(target, field, receiver);
        },
      }),
  );
  return {
    ...transactionClient,
    holiday: database.holiday,
    jobRun: database.jobRun,
    notification: database.notification,
    setting: database.setting,
    user: scopedUsers(database.user),
  };
}

function tickAt(date: string, time = "00:05", source = scheduler()) {
  return runJobsTick(source, fixedClock(deadlineInstant(date, time)));
}

function taskState(id: string) {
  return database.task.findUniqueOrThrow({
    where: { id },
    select: {
      acceptance: true,
      status: true,
      dueDate: true,
      dueTime: true,
      plannedDate: true,
      lastActivityAt: true,
      rolloverCount: true,
      updatedAt: true,
    },
  });
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  if (
    (await database.jobRun.count({ where: { runKey: { in: runKeys } } })) ||
    (await database.weeklySummary.count({
      where: { weekStart: { in: summaryDates } },
    })) ||
    (await database.notification.count({ where: summaryNotices }))
  )
    throw new Error("Weekly rollover fixture run keys already exist.");
  ownsRunKeys = true;
});
afterEach(async () => {
  if (ownsRunKeys) {
    await database.weeklySummary.deleteMany({
      where: { weekStart: { in: summaryDates } },
    });
    await database.jobRun.deleteMany({
      where: {
        OR: [
          { runKey: { in: runKeys } },
          {
            runKey: {
              startsWith: `${failureSummaryNotificationKeyPrefix}${prefix}`,
            },
          },
        ],
      },
    });
    ownsRunKeys = false;
  }
  await database.holiday.deleteMany({ where: { nameEn: prefix } });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("Friday rollover respects calendar anchors, eligibility, and the once-per-week checkpoint", async () => {
  await fixtures.createActors();
  const project = await fixtures.fixtureProject();
  const cutoffDate = calendarDateToStorage(weekEnd);
  const nextDay = calendarDateToStorage(friday);
  await database.holiday.createMany({
    data: [cutoffDate, nextDay].map((date) => ({
      date,
      nameEn: prefix,
      nameAr: prefix,
    })),
  });
  const eligible = await Promise.all([
    fixtureTask(),
    fixtureTask({
      projectId: project.id,
      status: "IN_PROGRESS",
      dueDate: cutoffDate,
      dueTime: "23:59",
      plannedDate: nextDay,
      rolloverCount: 2,
    }),
    fixtureTask({ status: "IN_REVIEW", dueDate: cutoffDate }),
  ]);
  const later = await fixtureTask({ dueDate: nextDay });
  const ineligible = await Promise.all([
    fixtureTask({ dueDate: cutoffDate, acceptance: "PENDING" }),
    fixtureTask({ dueDate: cutoffDate, acceptance: "DECLINED" }),
    fixtureTask({ dueDate: cutoffDate, status: "DONE" }),
    fixtureTask({ dueDate: cutoffDate, status: "DROPPED" }),
    fixtureTask({ dueDate: null }),
  ]);
  const existing = [later, ...eligible, ...ineligible];
  const originals = await Promise.all(existing.map(({ id }) => taskState(id)));

  expect((await tickAt(weekEnd, "06:55")).rollover).toBeNull();
  expect((await tickAt(friday, "00:00")).rollover).toBeNull();
  expect(
    await database.jobRun.findUnique({ where: { runKey: firstKey } }),
  ).toBeNull();
  expect(await Promise.all(existing.map(({ id }) => taskState(id)))).toEqual(
    originals,
  );

  const ticks = await Promise.all(
    Array.from({ length: 4 }, () => tickAt(friday)),
  );
  expect(ticks.map(({ failures }) => failures)).toEqual([[], [], [], []]);
  const recorded = { runKey: firstKey, recorded: true, rolledOver: 3 };
  const replay = { runKey: firstKey, recorded: false, rolledOver: 0 };
  const rollovers = ticks.map(({ rollover }) => rollover);
  expect(rollovers.filter((rollover) => rollover?.recorded)).toEqual([
    recorded,
  ]);
  expect(rollovers.filter((rollover) => !rollover?.recorded)).toEqual(
    Array.from({ length: 3 }, () => replay),
  );
  const recordedAt = deadlineInstant(friday, "00:05");
  const checkpoint = await database.jobRun.findUniqueOrThrow({
    where: { runKey: firstKey },
  });
  expect(checkpoint).toMatchObject({
    job: "rollover",
    ok: true,
    startedAt: recordedAt,
    finishedAt: recordedAt,
    details: { rolledOver: 3 },
  });
  for (const [index, task] of existing.entries()) {
    const original = originals[index];
    const rolled = eligible.some(({ id }) => id === task.id);
    const count = original.rolloverCount + Number(rolled);
    expect(await taskState(task.id)).toEqual({
      ...original,
      rolloverCount: count,
      updatedAt: rolled ? recordedAt : original.updatedAt,
    });
    expect(await activity(task.id)).toEqual(
      rolled
        ? [
            expect.objectContaining({
              type: "ROLLED_OVER",
              actorId: null,
              projectId: task.projectId,
              createdAt: recordedAt,
              data: { count, weekEnd },
            }),
          ]
        : [],
    );
  }

  expect((await tickAt(friday, "22:00")).rollover).toEqual(replay);
  expect((await tickAt(saturday)).rollover).toBeNull();
  expect((await tickAt(sunday)).rollover).toBeNull();
  expect(
    await database.jobRun.findUnique({ where: { runKey: firstKey } }),
  ).toEqual(checkpoint);
  expect(await activity(eligible[1].id)).toHaveLength(1);

  expect((await tickAt(nextFriday)).rollover).toEqual({
    runKey: secondKey,
    recorded: true,
    rolledOver: 4,
  });
  expect((await taskState(eligible[1].id)).rolloverCount).toBe(4);
  expect((await taskState(later.id)).rolloverCount).toBe(1);
  expect((await activity(eligible[1].id)).map(({ data }) => data)).toEqual([
    { count: 3, weekEnd },
    { count: 4, weekEnd: nextWeekEnd },
  ]);
  expect((await activity(later.id)).map(({ data }) => data)).toEqual([
    { count: 1, weekEnd: nextWeekEnd },
  ]);
  expect(await Promise.all(ineligible.map(({ id }) => taskState(id)))).toEqual(
    originals.slice(4),
  );
});

test("an empty Friday checkpoints once even if eligible work is present at a later tick", async () => {
  await fixtures.createActors();
  expect((await tickAt(friday)).rollover).toEqual({
    runKey: firstKey,
    recorded: true,
    rolledOver: 0,
  });
  const task = await fixtureTask({
    createdAt: deadlineInstant(friday, "00:07"),
  });
  expect((await tickAt(friday, "00:10")).rollover).toEqual({
    runKey: firstKey,
    recorded: false,
    rolledOver: 0,
  });
  expect((await taskState(task.id)).rolloverCount).toBe(0);
  expect(await activity(task.id)).toEqual([]);
});

test("private rollover belongs to the owner and stays out of shared counts and Sunday's digest", async () => {
  const actors = await fixtures.createActors();
  const shared = await fixtureTask();
  const own = await fixtureTask({
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    isPrivate: true,
  });
  expect((await tickAt(friday)).rollover).toEqual({
    runKey: firstKey,
    recorded: true,
    rolledOver: 1,
  });
  expect((await getTask(database, actors.owner, own.id)).rolloverCount).toBe(1);
  await expect(getTask(database, actors.admin, own.id)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  expect((await activity(own.id)).map(({ data }) => data)).toEqual([
    { count: 1, weekEnd },
  ]);
  expect(
    await database.jobRun.findUnique({ where: { runKey: firstKey } }),
  ).toMatchObject({
    details: { rolledOver: 1 },
  });
  const sundayMorning = fixedClock(deadlineInstant(sunday, "10:00"));
  const digest = await getDigestContent(database, actors.owner, sundayMorning);
  expect(
    digest.sections.map(({ kind, count, items }) => ({
      kind,
      count,
      taskIds: items.map(({ id }) => id),
    })),
  ).toEqual([
    { kind: "overdue", count: 1, taskIds: [shared.id] },
    { kind: "rollovers", count: 1, taskIds: [] },
  ]);
});

test("a failed audit rolls back the increment and the Friday retry recovers its checkpoint", async () => {
  const actors = await fixtures.createActors();
  const task = await fixtureTask();
  const original = await taskState(task.id);

  expect(await tickAt(friday, "00:05", scheduler(true))).toMatchObject({
    rollover: null,
    failures: ["rollover"],
  });
  expect(await taskState(task.id)).toEqual(original);
  expect(await activity(task.id)).toEqual([]);
  expect(
    await database.jobRun.findUnique({ where: { runKey: firstKey } }),
  ).toMatchObject({
    job: "rollover",
    ok: false,
    details: null,
  });

  const retriedAt = deadlineInstant(friday, "00:10");
  expect(await tickAt(friday, "00:10")).toMatchObject({
    rollover: { runKey: firstKey, recorded: true, rolledOver: 1 },
    failures: [],
  });
  expect(await taskState(task.id)).toEqual({
    ...original,
    rolloverCount: 1,
    updatedAt: retriedAt,
  });
  expect(await activity(task.id)).toEqual([
    expect.objectContaining({
      createdAt: retriedAt,
      data: { count: 1, weekEnd },
    }),
  ]);
  expect(
    await database.jobRun.findUnique({ where: { runKey: firstKey } }),
  ).toMatchObject({
    ok: true,
    finishedAt: retriedAt,
    details: { rolledOver: 1, recoveredFromFailure: true },
  });

  expect(await tickAt(saturday)).toMatchObject({
    rollover: null,
    failureSummary: {
      date: friday,
      failedRuns: 1,
      affectedJobs: 1,
      notified: 1,
    },
    failures: [],
  });
  expect(
    await database.notification.findUnique({
      where: {
        dedupeKey: `${failureSummaryNotificationKeyPrefix}${actors.admin.id}:${friday}`,
      },
      select: { data: true, type: true },
    }),
  ).toEqual({
    type: "JOB_FAILURE_SUMMARY",
    data: { date: friday, failedRuns: 1, affectedJobs: 1 },
  });
});
