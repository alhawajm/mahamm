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
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";
import { weeklySummaryNotificationType } from "../../src/lib/weekly-summary";
import {
  morningReminderJobs,
  morningReminderKey,
} from "../../src/server/jobs/morning-reminders";
import { runJobsTick } from "../../src/server/jobs/tick";
import {
  runWeeklySummary,
  weeklySummaryWindow,
} from "../../src/server/jobs/weekly-summary";
import { taskFixtures, type TaskActors } from "../helpers/task-fixtures";

const fixtures = taskFixtures("weekly-summary-job");
const { database, prefix } = fixtures;
const sunday = "2026-11-22";
const earlyFriday = "2026-11-20";
const monday = "2026-11-23";
const week = calendarDateToStorage(sunday);
const summaryKey = `summary:${sunday}`;
const scheduleKey = "summary.autoSendAt";
const tickTimes = ["12:00", "12:05"];
const runKeys = [
  summaryKey,
  `recur:${sunday}`,
  ...tickTimes.map(
    (time) => `heartbeat:${deadlineInstant(sunday, time).toISOString()}`,
  ),
  ...morningReminderJobs.map((job) => morningReminderKey(job, sunday)),
];
let actors: TaskActors;
let ownsWeek = false;

function scopedUsers(user: Prisma.TransactionClient["user"]) {
  return new Proxy(user, {
    get(target, field, receiver) {
      if (field === "findMany")
        return (args: Prisma.UserFindManyArgs) =>
          target.findMany({
            ...args,
            where: { AND: [args.where ?? {}, { id: { startsWith: prefix } }] },
          });
      return Reflect.get(target, field, receiver);
    },
  });
}

function scheduler(failNotice = false) {
  const transactions = fixtures.wrappedTransactions(
    (transaction) =>
      new Proxy(transaction, {
        get(target, field, receiver) {
          if (field === "user") return scopedUsers(target.user);
          if (field === "task")
            return new Proxy(target.task, {
              get(delegate, operation, delegateReceiver) {
                if (operation === "findMany")
                  return (args: Prisma.TaskFindManyArgs) =>
                    delegate.findMany({
                      ...args,
                      where: {
                        AND: [args.where ?? {}, { id: { startsWith: prefix } }],
                      },
                    });
                return Reflect.get(delegate, operation, delegateReceiver);
              },
            });
          if (field === "recurrence") return { findMany: async () => [] };
          if (field === "notification" && failNotice)
            return new Proxy(target.notification, {
              get(delegate, operation, delegateReceiver) {
                if (operation === "createMany")
                  return (args: Prisma.NotificationCreateManyArgs) => {
                    if (
                      [args.data]
                        .flat()
                        .some(
                          ({ type }) => type === weeklySummaryNotificationType,
                        )
                    )
                      throw new Error(
                        "Synthetic weekly summary notice failure",
                      );
                    return delegate.createMany(args);
                  };
                return Reflect.get(delegate, operation, delegateReceiver);
              },
            });
          return Reflect.get(target, field, receiver);
        },
      }),
  );
  return {
    ...transactions,
    holiday: database.holiday,
    jobRun: database.jobRun,
    notification: database.notification,
    setting: database.setting,
    user: scopedUsers(database.user),
  };
}

function post(date: string, time: string) {
  return runWeeklySummary(
    scheduler(),
    weeklySummaryWindow(deadlineInstant(date, time)),
  );
}

function notices() {
  return database.notification.findMany({
    where: {
      type: weeklySummaryNotificationType,
      userId: { startsWith: prefix },
    },
    orderBy: { userId: "asc" },
  });
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  if (
    (await database.jobRun.count({ where: { runKey: { in: runKeys } } })) ||
    (await database.weeklySummary.findUnique({ where: { weekStart: week } })) ||
    (await database.weeklyReview.findUnique({ where: { weekStart: week } }))
  )
    throw new Error("Weekly summary fixture run keys already exist.");
  ownsWeek = true;
  actors = await fixtures.createActors();
});
afterEach(async () => {
  if (ownsWeek) {
    await database.weeklySummary.deleteMany({ where: { weekStart: week } });
    await database.weeklyReview.deleteMany({ where: { weekStart: week } });
    await database.jobRun.deleteMany({
      where: {
        OR: [
          { runKey: { in: runKeys } },
          { runKey: { startsWith: `digest:in-app:${prefix}` } },
        ],
      },
    });
    ownsWeek = false;
  }
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("defaults to Bahrain Sunday noon and posts once to active management", async () => {
  const hiddenTitle = "Synthetic private work to exclude from scheduler data";
  const personalTask = await fixtures.fixtureTask({
    title: hiddenTitle,
    ownerId: actors.manager.id,
    creatorId: actors.manager.id,
    requesterId: actors.manager.id,
    isPrivate: true,
  });
  await database.user.update({
    where: { id: actors.reviewer.id },
    data: { role: "MANAGER", active: false },
  });

  await fixtures.withSetting(scheduleKey, undefined, async () => {
    await expect(post(sunday, "11:59")).resolves.toBeNull();
    const outcomes = await Promise.all([
      post(sunday, "12:00"),
      post(sunday, "12:00"),
    ]);
    expect(outcomes).toEqual(
      expect.arrayContaining([
        { runKey: summaryKey, recorded: true, notified: 3 },
        { runKey: summaryKey, recorded: false, notified: 0 },
      ]),
    );
  });

  const snapshot = await database.weeklySummary.findUniqueOrThrow({
    where: { weekStart: week },
  });
  expect(snapshot.publishedAt).toEqual(deadlineInstant(sunday, "12:00"));
  const recipients = await notices();
  expect(recipients.map(({ userId }) => userId)).toEqual([
    actors.admin.id,
    actors.executive.id,
    actors.manager.id,
  ]);
  expect(
    recipients.map(({ data, taskId, actorId, projectId }) => ({
      data,
      taskId,
      actorId,
      projectId,
    })),
  ).toEqual(
    Array.from({ length: 3 }, () => ({
      data: { weekStart: sunday },
      taskId: null,
      actorId: null,
      projectId: null,
    })),
  );
  const job = await database.jobRun.findUnique({
    where: { runKey: summaryKey },
  });
  expect(job).toMatchObject({
    job: "weeklySummary",
    ok: true,
    details: { notified: 3 },
  });
  const serialized = JSON.stringify({ snapshot, recipients, job });
  expect(serialized.includes(hiddenTitle)).toBe(false);
  expect(serialized.includes(personalTask.id)).toBe(false);

  // Publication remains its own durable duplicate guard if old JobRuns are pruned.
  await database.jobRun.delete({ where: { runKey: summaryKey } });
  await expect(post(monday, "10:00")).resolves.toMatchObject({
    recorded: false,
    notified: 0,
  });
  expect(await notices()).toHaveLength(3);
});

test("publishes after a review actually completes even when it happened before Sunday", async () => {
  const completedAt = deadlineInstant(earlyFriday, "10:00");
  await database.weeklyReview.create({
    data: {
      weekStart: week,
      facilitatorId: actors.manager.id,
      startedAt: completedAt,
      completedAt,
    },
  });
  await expect(post(earlyFriday, "09:59")).resolves.toBeNull();
  await expect(post(earlyFriday, "10:00")).resolves.toMatchObject({
    recorded: true,
    notified: 3,
  });
  await expect(post(sunday, "12:00")).resolves.toMatchObject({
    recorded: false,
    notified: 0,
  });
  expect(await notices()).toHaveLength(3);
});

test("honors a valid Sunday setting and catches up when the first tick is Monday", async () => {
  await fixtures.withSetting(
    scheduleKey,
    { day: "SUNDAY", time: "14:30" },
    async () => {
      await expect(post(sunday, "12:00")).resolves.toBeNull();
      await expect(post(sunday, "14:29")).resolves.toBeNull();
      await expect(post(monday, "10:00")).resolves.toMatchObject({
        recorded: true,
        notified: 3,
      });
    },
  );
});

test("a failed notification insert rolls back publication and the next tick repairs the weekly key", async () => {
  await fixtures.withSetting(
    scheduleKey,
    { day: "SUNDAY", time: "invalid" },
    async () => {
      const first = await runJobsTick(
        scheduler(true),
        fixedClock(deadlineInstant(sunday, "12:00")),
      );
      expect(first.weeklySummary).toBeNull();
      expect(first.failures).toContain("weeklySummary");
      expect(await notices()).toHaveLength(0);
      expect(
        await database.weeklySummary.findUnique({ where: { weekStart: week } }),
      ).toBeNull();
      expect(
        await database.jobRun.findUnique({ where: { runKey: summaryKey } }),
      ).toMatchObject({ ok: false, details: null });

      const second = await runJobsTick(
        scheduler(),
        fixedClock(deadlineInstant(sunday, "12:05")),
      );
      expect(second.weeklySummary).toEqual({
        runKey: summaryKey,
        recorded: true,
        notified: 3,
      });
      expect(second.failures).not.toContain("weeklySummary");
      expect(await notices()).toHaveLength(3);
      expect(
        await database.jobRun.findUnique({ where: { runKey: summaryKey } }),
      ).toMatchObject({
        ok: true,
        startedAt: deadlineInstant(sunday, "12:00"),
        finishedAt: deadlineInstant(sunday, "12:05"),
        details: { notified: 3, recoveredFromFailure: true },
      });
    },
  );
});
