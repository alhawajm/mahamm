import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import { calendarDateToStorage, deadlineInstant } from "../../src/lib/time";
import { runDailyDigest } from "../../src/server/jobs/daily-digest";
import type { Mailer } from "../../src/server/notify/graph-mailer";
import { sendOwnTestEmail } from "../../src/server/services/test-email";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("daily-digest");
const { database, fixtureTask, prefix } = fixtures;
const date = "2026-10-28";
const appOrigin = "https://mahamm.example.invalid";
const fixtureUsers = { id: { startsWith: prefix } };
const runFilter = { runKey: { startsWith: `digest:in-app:${prefix}` } };
let actors: TaskActors;

// Use the actual scheduler queries and transactions within the fixture users.
function scopeRecipients(afterSelection?: () => Promise<unknown>) {
  return new Proxy(database.user, {
    get(target, property, receiver) {
      if (property === "findMany") {
        return async (args: Prisma.UserFindManyArgs) => {
          const result = await target.findMany({
            ...args,
            where: { AND: [args.where ?? {}, fixtureUsers] },
          });
          await afterSelection?.();
          return result;
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
}
const schedulerDatabase = {
  ...fixtures.wrappedTransactions((transaction) => transaction),
  holiday: database.holiday,
  user: scopeRecipients(),
};

function mailer() {
  const send = vi
    .fn<Mailer["send"]>()
    .mockResolvedValue({ status: "accepted" });
  return { send, runtime: { appOrigin, mailer: { send } } };
}

function runKey(person = actors.owner, day = date) {
  return `digest:in-app:${person.id}:${day}`;
}

function readRun(key = runKey()) {
  return database.jobRun.findUnique({ where: { runKey: key } });
}

function notices() {
  return database.notification.findMany({
    where: { userId: fixtureUsers.id, type: "DAILY_DIGEST" },
  });
}

function configure(
  person: TaskActors[keyof TaskActors],
  data: Prisma.UserUpdateInput = {},
) {
  return database.user.update({
    where: { id: person.id },
    data: { digestEnabled: true, digestTime: "10:00", ...data },
  });
}

function dueTask(person = actors.owner, day = date) {
  return fixtureTask({
    ownerId: person.id,
    dueDate: calendarDateToStorage(day),
  });
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
  await database.user.updateMany({
    where: fixtureUsers,
    data: { digestEnabled: false },
  });
});
afterEach(async () => {
  await database.jobRun.deleteMany({
    where: {
      OR: [runFilter, { runKey: { startsWith: `digest:${prefix}` } }],
    },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

describe("daily digest scheduling", () => {
  test("overlapping and repeated ticks post one generic notice without contacting a mail provider", async () => {
    await configure(actors.owner);
    await fixtureTask({
      acceptance: "PENDING",
      dueDate: null,
      createdAt: deadlineInstant("2026-10-26", "10:00"),
    });
    await fixtureTask({
      isPrivate: true,
      title: "Synthetic private digest item",
      ownerId: actors.owner.id,
      creatorId: actors.owner.id,
      requesterId: actors.owner.id,
      dueDate: calendarDateToStorage(date),
    });

    const selected = Promise.withResolvers<void>();
    let arrivals = 0;
    const user = scopeRecipients(async () => {
      if (++arrivals === 2) selected.resolve();
      await selected.promise;
    });
    const overlapping = { ...schedulerDatabase, user };
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected network call"));
    try {
      const results = await Promise.all([
        runDailyDigest(overlapping, clock),
        runDailyDigest(overlapping, clock),
      ]);
      expect(results.map(({ notified }) => notified).sort()).toEqual([0, 1]);
      expect(results.every(({ failed }) => failed === 0)).toBe(true);
      await expect(runDailyDigest(schedulerDatabase, clock)).resolves.toEqual({
        date,
        workingDay: true,
        notified: 0,
        empty: 0,
        failed: 0,
      });
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }

    expect(await database.jobRun.count({ where: runFilter })).toBe(1);
    expect(await readRun()).toMatchObject({
      job: "digest",
      startedAt: instant,
      finishedAt: instant,
      ok: true,
      details: { state: "notified" },
    });
    expect(await notices()).toEqual([
      {
        id: expect.any(String),
        type: "DAILY_DIGEST",
        dedupeKey: runKey(),
        userId: actors.owner.id,
        taskId: null,
        projectId: null,
        actorId: null,
        eventRequestBatchId: null,
        emailedAt: null,
        pushHeldAt: null,
        batchPushHeldAt: null,
        pushActionUsedAt: null,
        pushedAt: null,
        readAt: null,
        data: {},
        createdAt: instant,
      },
    ]);
  });

  test("uses each active recipient's Bahrain time and digest preference", async () => {
    await Promise.all([
      configure(actors.owner),
      configure(actors.creator, { digestEnabled: false }),
      configure(actors.requester, { active: false }),
      configure(actors.reviewer, { digestTime: "10:01" }),
      configure(actors.manager, { digestTime: "25:00" }),
    ]);
    await Promise.all(
      [
        actors.owner,
        actors.creator,
        actors.requester,
        actors.reviewer,
        actors.manager,
      ].map((person) => dueTask(person)),
    );
    const before = fixedClock(new Date(instant.getTime() - 1));
    await expect(
      runDailyDigest(schedulerDatabase, before),
    ).resolves.toMatchObject({ notified: 0, empty: 0, failed: 0 });
    expect(await database.jobRun.count({ where: runFilter })).toBe(0);

    await expect(runDailyDigest(schedulerDatabase, clock)).resolves.toEqual({
      date,
      workingDay: true,
      notified: 1,
      empty: 0,
      failed: 0,
    });
    expect((await notices()).map(({ userId }) => userId)).toEqual([
      actors.owner.id,
    ]);
    expect(await database.jobRun.count({ where: runFilter })).toBe(1);
  });

  test.each([
    { condition: "turns off the digest", change: { digestEnabled: false } },
    { condition: "is deactivated", change: { active: false } },
    { condition: "postpones the digest", change: { digestTime: "10:01" } },
    {
      condition: "has an invalid stored schedule",
      change: { digestTime: "25:00" },
    },
  ])(
    "rechecks eligibility when the selected recipient $condition",
    async ({ change }) => {
      await configure(actors.owner);
      await dueTask();
      const user = scopeRecipients(() => configure(actors.owner, change));
      await expect(
        runDailyDigest({ ...schedulerDatabase, user }, clock),
      ).resolves.toMatchObject({
        notified: 0,
        empty: 0,
        failed: 0,
      });
      expect(await readRun()).toBeNull();
      expect(await notices()).toEqual([]);
    },
  );

  test("checks current visibility and request assignment after selecting recipients", async () => {
    await Promise.all([configure(actors.owner), configure(actors.reviewer)]);
    const [noticeable, transferred] = await Promise.all([
      fixtureTask({
        ownerId: actors.owner.id,
        requesterId: actors.owner.id,
        creatorId: actors.owner.id,
        dueDate: calendarDateToStorage(date),
      }),
      fixtureTask({ acceptance: "PENDING", dueDate: null }),
    ]);
    const user = scopeRecipients(() =>
      Promise.all([
        database.task.update({
          where: { id: noticeable.id },
          data: { isPrivate: true },
        }),
        database.task.update({
          where: { id: transferred.id },
          data: { ownerId: actors.reviewer.id },
        }),
      ]),
    );
    await expect(
      runDailyDigest({ ...schedulerDatabase, user }, clock),
    ).resolves.toMatchObject({ notified: 1, empty: 1, failed: 0 });
    expect((await notices()).map(({ userId }) => userId)).toEqual([
      actors.reviewer.id,
    ]);
    expect(await readRun()).toMatchObject({
      ok: true,
      details: { state: "empty" },
    });
  });

  test("checkpoints a private-only day without a notice and checks again the next working day", async () => {
    await configure(actors.owner);
    await fixtureTask({
      isPrivate: true,
      ownerId: actors.owner.id,
      creatorId: actors.owner.id,
      requesterId: actors.owner.id,
      dueDate: calendarDateToStorage(date),
    });

    await expect(
      runDailyDigest(schedulerDatabase, clock),
    ).resolves.toMatchObject({ empty: 1, notified: 0, failed: 0 });
    expect(await readRun()).toMatchObject({
      ok: true,
      details: { state: "empty" },
    });
    await dueTask();
    await expect(
      runDailyDigest(schedulerDatabase, clock),
    ).resolves.toMatchObject({ empty: 0, notified: 0, failed: 0 });
    expect(await notices()).toEqual([]);

    const nextDate = "2026-10-29";
    const next = fixedClock(deadlineInstant(nextDate, "10:00"));
    await expect(
      runDailyDigest(schedulerDatabase, next),
    ).resolves.toMatchObject({ date: nextDate, notified: 1, failed: 0 });
    expect((await notices()).map(({ dedupeKey }) => dedupeKey)).toEqual([
      runKey(actors.owner, nextDate),
    ]);
    expect(await readRun(runKey(actors.owner, nextDate))).toMatchObject({
      ok: true,
    });
  });

  test("skips Friday, Saturday, and a configured holiday", async () => {
    const holidayDate = "2026-10-29";
    const holiday = {
      date: calendarDateToStorage(holidayDate),
      nameEn: `${prefix} holiday`,
      nameAr: `${prefix} holiday`,
    };
    await configure(actors.owner);
    await dueTask();
    const inserted = await database.holiday.createMany({
      data: [holiday],
      skipDuplicates: true,
    });
    try {
      for (const excluded of [holidayDate, "2026-10-30", "2026-10-31"]) {
        const at = fixedClock(deadlineInstant(excluded, "10:00"));
        await expect(runDailyDigest(schedulerDatabase, at)).resolves.toEqual({
          date: excluded,
          workingDay: false,
          notified: 0,
          empty: 0,
          failed: 0,
        });
      }
      expect(await database.jobRun.count({ where: runFilter })).toBe(0);
      expect(await notices()).toEqual([]);
    } finally {
      if (inserted.count) await database.holiday.deleteMany({ where: holiday });
    }
  });

  test("respects a holiday added after the recipients were selected", async () => {
    const holiday = {
      date: calendarDateToStorage(date),
      nameEn: `${prefix} added holiday`,
      nameAr: `${prefix} added holiday`,
    };
    await configure(actors.owner);
    await dueTask();
    const user = scopeRecipients(() =>
      database.holiday.create({ data: holiday }),
    );
    try {
      await expect(
        runDailyDigest({ ...schedulerDatabase, user }, clock),
      ).resolves.toEqual({
        date,
        workingDay: true,
        notified: 0,
        empty: 0,
        failed: 0,
      });
      expect(await readRun()).toBeNull();
      expect(await notices()).toEqual([]);
    } finally {
      await database.holiday.deleteMany({ where: holiday });
    }
  });

  test.each([
    { delegate: "task", operation: "findMany" },
    { delegate: "notification", operation: "createMany" },
  ] as const)(
    "records and retries a failed $delegate $operation",
    async ({ delegate, operation }) => {
      await configure(actors.owner);
      await dueTask();
      const fault = fixtures.wrappedTransactions(
        (transaction) =>
          new Proxy(transaction, {
            get(target, property, receiver) {
              if (property !== delegate)
                return Reflect.get(target, property, receiver);
              return new Proxy(target[delegate], {
                get(model, field, modelReceiver) {
                  if (field !== operation)
                    return Reflect.get(model, field, modelReceiver);
                  return () => {
                    throw new Error("Synthetic digest failure.");
                  };
                },
              });
            },
          }),
      );
      await expect(
        runDailyDigest({ ...schedulerDatabase, ...fault }, clock),
      ).resolves.toMatchObject({ notified: 0, failed: 1 });
      expect(await readRun()).toMatchObject({
        ok: false,
        startedAt: instant,
        finishedAt: instant,
      });
      expect(await notices()).toEqual([]);

      await expect(
        runDailyDigest(schedulerDatabase, clock),
      ).resolves.toMatchObject({ notified: 1, failed: 0 });
      expect(await readRun()).toMatchObject({
        ok: true,
        finishedAt: instant,
        details: { state: "notified", recoveredFromFailure: true },
      });
      expect((await notices()).map(({ dedupeKey }) => dedupeKey)).toEqual([
        runKey(),
      ]);
    },
  );

  test("keeps legacy email records separate from in-app delivery", async () => {
    await configure(actors.owner);
    await dueTask();
    const legacyKey = `digest:${actors.owner.id}:${date}`;
    await database.jobRun.create({
      data: {
        job: "digest",
        runKey: legacyKey,
        startedAt: instant,
        finishedAt: instant,
        ok: true,
      },
    });
    await database.notification.create({
      data: {
        type: "DAILY_DIGEST",
        dedupeKey: legacyKey,
        userId: actors.owner.id,
        createdAt: instant,
        emailedAt: instant,
      },
    });
    await expect(
      runDailyDigest(schedulerDatabase, clock),
    ).resolves.toMatchObject({ notified: 1, failed: 0 });
    expect(await notices()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ dedupeKey: legacyKey, emailedAt: instant }),
        expect.objectContaining({ dedupeKey: runKey(), emailedAt: null }),
      ]),
    );
    expect(await readRun()).toMatchObject({ ok: true });
  });

  test("keeps an existing in-app notice when restoring a missing job record", async () => {
    await configure(actors.owner);
    await dueTask();
    await database.notification.create({
      data: {
        type: "DAILY_DIGEST",
        dedupeKey: runKey(),
        userId: actors.owner.id,
        createdAt: instant,
        readAt: instant,
      },
    });
    await expect(
      runDailyDigest(schedulerDatabase, clock),
    ).resolves.toMatchObject({ notified: 0, failed: 0 });
    expect(await readRun()).toMatchObject({
      ok: true,
      details: { state: "notified" },
    });
    expect(await notices()).toEqual([
      expect.objectContaining({ dedupeKey: runKey(), readAt: instant }),
    ]);
  });
});

describe("admin test email", () => {
  test("uses the current admin's own email and saved language", async () => {
    await configure(actors.admin, { onboardedAt: instant, locale: "ar" });
    const { send, runtime } = mailer();
    const staleSession = { ...actors.admin, email: actors.outsider.email };
    await expect(
      sendOwnTestEmail(database, staleSession, actors.admin.id, () => runtime),
    ).resolves.toEqual({ status: "accepted" });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: actors.admin.email,
        html: expect.stringContaining('<html lang="ar" dir="rtl">'),
      }),
    );
  });

  test("denies anonymous, non-admin, incomplete, inactive, and account-mismatched requests", async () => {
    const { send, runtime } = mailer();
    const delivery = vi.fn(() => runtime);
    await expect(
      sendOwnTestEmail(database, null, actors.admin.id, delivery),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    const outdatedRole = { ...actors.manager, role: "ADMIN" as const };
    await expect(
      sendOwnTestEmail(database, outdatedRole, actors.manager.id, delivery),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      sendOwnTestEmail(database, actors.admin, actors.admin.id, delivery),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await configure(actors.admin, { onboardedAt: instant });
    await expect(
      sendOwnTestEmail(database, actors.admin, actors.owner.id, delivery),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await configure(actors.admin, { active: false });
    await expect(
      sendOwnTestEmail(database, actors.admin, actors.admin.id, delivery),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(delivery).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  test("reports missing configuration and uncertain transport acceptance", async () => {
    await configure(actors.admin, { onboardedAt: instant });
    await expect(
      sendOwnTestEmail(database, actors.admin, actors.admin.id, () => null),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    const { send, runtime } = mailer();
    send.mockRejectedValueOnce(new Error("Synthetic connection interruption."));
    await expect(
      sendOwnTestEmail(database, actors.admin, actors.admin.id, () => runtime),
    ).resolves.toEqual({ status: "unknown", code: "ACCEPTANCE_UNKNOWN" });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
