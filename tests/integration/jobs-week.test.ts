import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";
import { tickClock } from "../../src/server/jobs/arguments";
import { runJobsTick } from "../../src/server/jobs/tick";
import { taskFixtures } from "../helpers/task-fixtures";

const fixtures = taskFixtures("jobs-week");
const { database, prefix } = fixtures;
const days = [25, 26, 27, 28, 29, 30, 31].map((day) => `2026-10-${day}`);
const holiday = {
  date: calendarDateToStorage("2026-10-26"),
  nameEn: prefix,
  nameAr: prefix,
};
const heartbeatKeys = days.map(
  (day) => `heartbeat:${deadlineInstant(day, "10:00").toISOString()}`,
);
const scheduleFailureKey = `schedule:${heartbeatKeys[3]}`;
const heldFailureKey = `deliverHeldPush:${heartbeatKeys[3]}`;
const digestPrefix = `digest:in-app:${prefix}`;
let ownsWeek = false;

const fixtureSchedule = {
  ...fixtures.wrappedTransactions((transaction) => transaction),
  jobRun: database.jobRun,
  notification: database.notification,
  holiday: database.holiday,
  setting: database.setting,
  user: new Proxy(database.user, {
    get(target, property, receiver) {
      if (property === "findMany")
        return (args: Prisma.UserFindManyArgs) =>
          target.findMany({
            ...args,
            where: { AND: [args.where ?? {}, { id: { startsWith: prefix } }] },
          });
      return Reflect.get(target, property, receiver);
    },
  }),
};

beforeAll(fixtures.connect, 30_000);
afterEach(async () => {
  if (ownsWeek) {
    await database.jobRun.deleteMany({
      where: {
        OR: [
          {
            runKey: {
              in: [...heartbeatKeys, scheduleFailureKey, heldFailureKey],
            },
          },
          { runKey: { startsWith: digestPrefix } },
        ],
      },
    });
    await database.holiday.deleteMany({ where: holiday });
  }
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("replaying a simulated Bahrain week creates the expected heartbeat and digest runs once", async () => {
  if (await database.jobRun.count({ where: { runKey: { in: heartbeatKeys } } }))
    throw new Error("The simulated week already has scheduler records.");
  ownsWeek = true;
  const actors = await fixtures.createActors();
  await database.user.updateMany({
    where: { id: { startsWith: prefix } },
    data: { digestEnabled: false },
  });
  await database.user.update({
    where: { id: actors.owner.id },
    data: { digestEnabled: true, digestTime: "10:00" },
  });
  await database.holiday.createMany({ data: [holiday], skipDuplicates: true });
  await fixtures.fixtureTask({
    dueDate: calendarDateToStorage(days[0]),
    createdAt: deadlineInstant(days[0], "06:00"),
  });

  const workingDays = days.filter((day) =>
    ["25", "27", "28", "29"].includes(day.slice(-2)),
  );
  for (const day of days) {
    const simulation = tickClock([`--now=${day}T10:00:00+03:00`]);
    const workingDay = workingDays.includes(day);
    await expect(
      runJobsTick(fixtureSchedule, simulation),
    ).resolves.toMatchObject({
      recorded: true,
      digest: {
        date: day,
        workingDay,
        notified: workingDay ? 1 : 0,
        failed: 0,
      },
      failures: [],
    });
    await expect(
      runJobsTick(fixtureSchedule, simulation),
    ).resolves.toMatchObject({
      recorded: false,
      digest: { date: day, notified: 0, failed: 0 },
      failures: [],
    });
  }

  const runs = await database.jobRun.findMany({
    where: {
      OR: [
        { runKey: { in: heartbeatKeys } },
        { runKey: { startsWith: digestPrefix } },
      ],
    },
    select: { runKey: true, ok: true },
  });
  const digestKeys = workingDays.map(
    (day) => `digest:in-app:${actors.owner.id}:${day}`,
  );
  expect(runs).toHaveLength(heartbeatKeys.length + digestKeys.length);
  expect(runs).toEqual(
    expect.arrayContaining(
      [...heartbeatKeys, ...digestKeys].map((runKey) => ({ runKey, ok: true })),
    ),
  );
  const notifications = await database.notification.findMany({
    where: { userId: actors.owner.id, type: "DAILY_DIGEST" },
    select: { dedupeKey: true },
  });
  expect(notifications.map(({ dedupeKey }) => dedupeKey).sort()).toEqual(
    digestKeys.sort(),
  );
});

test("a failed schedule lookup records one failure without suppressing failure reporting", async () => {
  ownsWeek = true;
  const brokenSchedule = new Proxy(database.setting, {
    get(target, property, receiver) {
      if (property === "findMany")
        return () => Promise.reject(new Error("fixture database detail"));
      return Reflect.get(target, property, receiver);
    },
  });
  const isolated = {
    ...fixtureSchedule,
    setting: brokenSchedule,
  };
  const clock = tickClock(["--now=2026-10-28T10:00:00+03:00"]);
  const send = async () => {
    throw new Error("No email should be sent without a previous-day failure");
  };
  for (const recorded of [true, false]) {
    await expect(
      runJobsTick(isolated, clock, {
        mail: { appOrigin: "https://mahamm.example.invalid", mailer: { send } },
      }),
    ).resolves.toMatchObject({
      recorded,
      digest: null,
      heldPush: null,
      failureSummary: { date: "2026-10-27", notified: 0 },
      failureEmail: { accepted: 0, fallback: 0 },
      failures: ["schedule"],
    });
  }
  const failures = await database.jobRun.findMany({
    where: { runKey: scheduleFailureKey },
  });
  expect(failures).toHaveLength(1);
  expect(failures[0]).toMatchObject({
    job: "schedule",
    ok: false,
    details: null,
  });
});

test("held-push claim failure is recorded once and the notice remains queued", async () => {
  ownsWeek = true;
  const actors = await fixtures.createActors();
  const task = await fixtures.fixtureTask({ ownerId: actors.owner.id });
  const clock = tickClock(["--now=2026-10-28T10:00:00+03:00"]);
  const queued = await database.notification.create({
    data: {
      userId: actors.owner.id,
      taskId: task.id,
      type: "REQUEST_RECEIVED",
      dedupeKey: `${prefix}:held-notice`,
      pushHeldAt: clock.now(),
      createdAt: clock.now(),
    },
    select: { id: true },
  });
  const fault = fixtures.wrappedTransactions(
    (transaction) =>
      new Proxy(transaction, {
        get(target, property, receiver) {
          if (property !== "notification")
            return Reflect.get(target, property, receiver);
          return new Proxy(target.notification, {
            get(model, field, modelReceiver) {
              if (field === "findUnique")
                return () =>
                  Promise.reject(new Error("synthetic read failure"));
              return Reflect.get(model, field, modelReceiver);
            },
          });
        },
      }),
  );
  const push = async () => "delivered" as const;
  for (const recorded of [true, false]) {
    await expect(
      runJobsTick({ ...fixtureSchedule, ...fault }, clock, { push }),
    ).resolves.toMatchObject({
      recorded,
      heldPush: { delivered: 0, failed: 1, unrecordedFailures: 1 },
      failures: ["deliverHeldPush"],
    });
  }
  expect(
    await database.jobRun.count({ where: { runKey: heldFailureKey } }),
  ).toBe(1);
  await expect(
    database.notification.findUnique({ where: { id: queued.id } }),
  ).resolves.toMatchObject({ pushHeldAt: clock.now(), pushedAt: null });
});
