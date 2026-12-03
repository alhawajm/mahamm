import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";
import { tickClock } from "../../src/server/jobs/arguments";
import {
  morningReminderJobs,
  morningReminderKey,
} from "../../src/server/jobs/morning-reminders";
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
const pushConfigurationKey = `pushConfiguration:${heartbeatKeys[3]}`;
const digestPrefix = `digest:in-app:${prefix}`;
const workingDays = [days[0], days[2], days[3], days[4]];
const reminderKeys = workingDays.flatMap((date) =>
  morningReminderJobs.map((job) => morningReminderKey(job, date)),
);
const rolloverKey = `rollover:${days[4]}`;
const summaryWeek = calendarDateToStorage(days[0]);
const summaryKey = `summary:${days[0]}`;
const recurrenceKeys = days.map((day) => `recur:${day}`);
const fixedKeys = [
  ...heartbeatKeys,
  ...reminderKeys,
  rolloverKey,
  summaryKey,
  ...recurrenceKeys,
  scheduleFailureKey,
  heldFailureKey,
  pushConfigurationKey,
];
let ownsWeek = false;

function scopePerson(user: Prisma.TransactionClient["user"]) {
  return new Proxy(user, {
    get(target, property, receiver) {
      if (property === "findMany")
        return (args: Prisma.UserFindManyArgs) =>
          target.findMany({
            ...args,
            where: { AND: [args.where ?? {}, { id: { startsWith: prefix } }] },
          });
      return Reflect.get(target, property, receiver);
    },
  });
}

function scopeTasks(transaction: Prisma.TransactionClient) {
  const user = scopePerson(transaction.user);
  const task = new Proxy(transaction.task, {
    get(target, property, receiver) {
      if (property === "findMany")
        return (args: Prisma.TaskFindManyArgs) =>
          target.findMany({
            ...args,
            where: { AND: [args.where ?? {}, { id: { startsWith: prefix } }] },
          });
      if (property === "updateManyAndReturn")
        return (args: Prisma.TaskUpdateManyAndReturnArgs) =>
          target.updateManyAndReturn({
            ...args,
            where: { AND: [args.where ?? {}, { id: { startsWith: prefix } }] },
          });
      return Reflect.get(target, property, receiver);
    },
  });
  return new Proxy(transaction, {
    get(target, property, receiver) {
      if (property === "user") return user;
      if (property === "task") return task;
      return Reflect.get(target, property, receiver);
    },
  });
}

const fixtureSchedule = {
  ...fixtures.wrappedTransactions(scopeTasks),
  jobRun: database.jobRun,
  notification: database.notification,
  holiday: database.holiday,
  setting: database.setting,
  user: scopePerson(database.user),
};

beforeAll(fixtures.connect, 30_000);
async function claimWeek() {
  if (
    (await database.jobRun.count({ where: { runKey: { in: fixedKeys } } })) ||
    (await database.weeklySummary.findUnique({
      where: { weekStart: summaryWeek },
      select: { weekStart: true },
    }))
  )
    throw new Error("The simulated week already has scheduler records.");
  ownsWeek = true;
}

afterEach(async () => {
  if (ownsWeek) {
    await database.weeklySummary.deleteMany({
      where: { weekStart: summaryWeek },
    });
    await database.jobRun.deleteMany({
      where: {
        OR: [
          {
            runKey: {
              in: fixedKeys,
            },
          },
          { runKey: { startsWith: digestPrefix } },
        ],
      },
    });
    await database.holiday.deleteMany({ where: holiday });
    ownsWeek = false;
  }
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("an invalid push setup records one failure without stopping the other jobs", async () => {
  await claimWeek();
  const date = days[3];
  const clock = tickClock([`--now=${date}T10:00:00+03:00`]);
  for (const recorded of [true, false]) {
    await expect(
      runJobsTick(fixtureSchedule, clock, { pushSetupFailed: true }),
    ).resolves.toMatchObject({
      recorded,
      failures: ["pushConfiguration"],
      digest: { date, failed: 0 },
      heldPush: { failed: 0 },
    });
  }
  expect(
    await database.jobRun.findUnique({
      where: { runKey: pushConfigurationKey },
      select: { ok: true },
    }),
  ).toEqual({ ok: false });
});

test("replaying a simulated Bahrain week creates each eligible scheduled run once", async () => {
  await claimWeek();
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
  const task = await fixtures.fixtureTask({
    dueDate: calendarDateToStorage(days[0]),
    createdAt: deadlineInstant(days[0], "06:00"),
  });

  for (const day of days) {
    const simulation = tickClock([`--now=${day}T10:00:00+03:00`]);
    const workingDay = workingDays.includes(day);
    const friday = day === days[5];
    const summaryDue = day > days[0] && day <= days[4];
    await expect(
      runJobsTick(fixtureSchedule, simulation),
    ).resolves.toMatchObject({
      recorded: true,
      rollover: friday
        ? { runKey: rolloverKey, recorded: true, rolledOver: 1 }
        : null,
      recurrence: { runKey: `recur:${day}`, recorded: true, created: 0 },
      reminders: workingDay
        ? morningReminderJobs.map((job) => ({ job, recorded: true }))
        : [],
      digest: {
        date: day,
        workingDay,
        notified: workingDay ? 1 : 0,
        failed: 0,
      },
      weeklySummary: summaryDue
        ? {
            runKey: summaryKey,
            recorded: day === days[1],
            notified: day === days[1] ? 3 : 0,
          }
        : null,
      failures: [],
    });
    await expect(
      runJobsTick(fixtureSchedule, simulation),
    ).resolves.toMatchObject({
      recorded: false,
      rollover: friday
        ? { runKey: rolloverKey, recorded: false, rolledOver: 0 }
        : null,
      recurrence: { runKey: `recur:${day}`, recorded: false, created: 0 },
      reminders: workingDay
        ? morningReminderJobs.map((job) => ({ job, recorded: false }))
        : [],
      digest: { date: day, notified: 0, failed: 0 },
      weeklySummary: summaryDue
        ? { runKey: summaryKey, recorded: false, notified: 0 }
        : null,
      failures: [],
    });
  }

  const runs = await database.jobRun.findMany({
    where: {
      OR: [
        {
          runKey: {
            in: [
              ...heartbeatKeys,
              ...reminderKeys,
              rolloverKey,
              summaryKey,
              ...recurrenceKeys,
            ],
          },
        },
        { runKey: { startsWith: digestPrefix } },
      ],
    },
    select: { runKey: true, ok: true },
  });
  const digestKeys = workingDays.map(
    (day) => `digest:in-app:${actors.owner.id}:${day}`,
  );
  const expectedKeys = [
    ...heartbeatKeys,
    ...digestKeys,
    ...reminderKeys,
    rolloverKey,
    summaryKey,
    ...recurrenceKeys,
  ];
  expect(runs).toHaveLength(expectedKeys.length);
  expect(runs).toEqual(
    expect.arrayContaining(
      expectedKeys.map((runKey) => ({
        runKey,
        ok: true,
      })),
    ),
  );
  expect(
    await database.task.findUnique({
      where: { id: task.id },
      select: { rolloverCount: true },
    }),
  ).toEqual({ rolloverCount: 1 });
  const notifications = await database.notification.findMany({
    where: { userId: actors.owner.id, type: "DAILY_DIGEST" },
    select: { dedupeKey: true },
  });
  expect(notifications.map(({ dedupeKey }) => dedupeKey).sort()).toEqual(
    digestKeys.sort(),
  );
}, 30_000);

test("a failed schedule lookup records one failure without suppressing failure reporting", async () => {
  await claimWeek();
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
  await claimWeek();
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
      new Proxy(scopeTasks(transaction), {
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

test("one failed morning rule is checkpointed, then retried without rerunning the other rules", async () => {
  await claimWeek();
  const date = days[3];
  const runKey = morningReminderKey("overdue", date);
  const broken = fixtures.wrappedTransactions(
    (transaction) =>
      new Proxy(scopeTasks(transaction), {
        get(target, property, receiver) {
          if (property !== "jobRun")
            return Reflect.get(target, property, receiver);
          return new Proxy(target.jobRun, {
            get(model, field, modelReceiver) {
              if (field === "findUnique")
                return (args: Prisma.JobRunFindUniqueArgs) => {
                  if (args.where.runKey === runKey)
                    throw new Error("Synthetic rule failure");
                  return model.findUnique(args);
                };
              return Reflect.get(model, field, modelReceiver);
            },
          });
        },
      }),
  );
  const clock = tickClock([`--now=${date}T10:00:00+03:00`]);
  await expect(
    runJobsTick({ ...fixtureSchedule, ...broken }, clock),
  ).resolves.toMatchObject({
    reminders: [
      { job: "inbox", recorded: true },
      { job: "review", recorded: true },
      { job: "stale", recorded: true },
    ],
    failures: ["overdue"],
  });
  await expect(
    database.jobRun.findUnique({ where: { runKey } }),
  ).resolves.toMatchObject({ ok: false });
  await expect(runJobsTick(fixtureSchedule, clock)).resolves.toMatchObject({
    reminders: [
      { job: "overdue", recorded: true },
      { job: "inbox", recorded: false },
      { job: "review", recorded: false },
      { job: "stale", recorded: false },
    ],
    failures: [],
  });
  await expect(
    database.jobRun.findUnique({ where: { runKey } }),
  ).resolves.toMatchObject({
    ok: true,
    details: { recoveredFromFailure: true },
  });
  const tomorrow = tickClock([`--now=${days[4]}T10:00:00+03:00`]);
  await expect(runJobsTick(fixtureSchedule, tomorrow)).resolves.toMatchObject({
    failureSummary: { date, failedRuns: 1, affectedJobs: 1 },
    failures: [],
  });
});
