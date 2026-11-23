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
const runFilter = { runKey: { startsWith: `digest:${prefix}` } };
let actors: TaskActors;

// Keep the real row selection and transactions while excluding unrelated test
// accounts that share the isolated PostgreSQL database.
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
  jobRun: database.jobRun,
  user: scopeRecipients(),
};

function mailer() {
  const send = vi
    .fn<Mailer["send"]>()
    .mockResolvedValue({ status: "accepted" });
  return { send, runtime: { appOrigin, mailer: { send } } };
}

function runKey(person = actors.owner, day = date) {
  return `digest:${person.id}:${day}`;
}

function readRun(key = runKey()) {
  return database.jobRun.findUnique({ where: { runKey: key } });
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
  await database.jobRun.deleteMany({ where: runFilter });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

describe("daily digest scheduling", () => {
  test("overlapping and repeated ticks dispatch a claimed digest just once", async () => {
    await configure(actors.owner);
    const privateTitle = "Synthetic private digest item";
    const sharedTitle = "Synthetic shared digest item";
    await fixtureTask({
      title: sharedTitle,
      ownerId: actors.owner.id,
      dueDate: calendarDateToStorage(date),
    });
    await fixtureTask({
      isPrivate: true,
      title: privateTitle,
      ownerId: actors.owner.id,
      creatorId: actors.owner.id,
      requesterId: actors.owner.id,
      dueDate: calendarDateToStorage(date),
    });
    const { send, runtime } = mailer();
    const dispatch = Promise.withResolvers<void>();
    const response =
      Promise.withResolvers<Awaited<ReturnType<Mailer["send"]>>>();
    send.mockImplementation(async () => {
      dispatch.resolve();
      return response.promise;
    });

    const first = runDailyDigest(schedulerDatabase, clock, runtime);
    try {
      await Promise.race([
        dispatch.promise,
        first.then(() => {
          throw new Error("The first tick completed before claiming delivery.");
        }),
      ]);
      expect(await readRun()).toMatchObject({
        job: "digest",
        startedAt: instant,
        finishedAt: null,
        ok: null,
        details: { state: "claimed" },
      });
      await expect(
        runDailyDigest(schedulerDatabase, clock, runtime),
      ).resolves.toMatchObject({ workingDay: true, accepted: 0 });
      expect(send).toHaveBeenCalledTimes(1);
      expect(
        await database.notification.findUnique({
          where: { dedupeKey: runKey() },
        }),
      ).toBeNull();
    } finally {
      response.resolve({ status: "accepted" });
      await first;
    }
    await expect(first).resolves.toMatchObject({ date, accepted: 1 });
    await expect(
      runDailyDigest(schedulerDatabase, clock, runtime),
    ).resolves.toMatchObject({ accepted: 0 });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: actors.owner.email,
        text: expect.stringContaining(sharedTitle),
        html: expect.stringContaining(sharedTitle),
      }),
    );
    expect(send.mock.calls[0][0].text).not.toContain(privateTitle);
    expect(send.mock.calls[0][0].html).not.toContain(privateTitle);
    expect(await readRun()).toMatchObject({
      ok: true,
      finishedAt: instant,
      details: { state: "accepted" },
    });
    expect(
      await database.notification.findUnique({
        where: { dedupeKey: runKey() },
      }),
    ).toMatchObject({
      type: "DAILY_DIGEST",
      userId: actors.owner.id,
      taskId: null,
      projectId: null,
      actorId: null,
      emailedAt: instant,
      data: {},
    });
  });

  test("uses each active recipient's Bahrain time, digest preference, and locale", async () => {
    await Promise.all([
      configure(actors.owner, { locale: "ar" }),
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
    const { send, runtime } = mailer();
    const before = fixedClock(new Date(instant.getTime() - 1));
    await expect(
      runDailyDigest(schedulerDatabase, before, runtime),
    ).resolves.toMatchObject({ accepted: 0 });
    expect(await database.jobRun.count({ where: runFilter })).toBe(0);

    await expect(
      runDailyDigest(schedulerDatabase, clock, runtime),
    ).resolves.toMatchObject({ date, workingDay: true, accepted: 1 });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        to: actors.owner.email,
        html: expect.stringContaining('<html lang="ar" dir="rtl">'),
      }),
    );
    expect(await database.jobRun.count({ where: runFilter })).toBe(1);
  });

  test.each([
    { condition: "turns off the digest", change: { digestEnabled: false } },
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
      const { send, runtime } = mailer();
      const user = scopeRecipients(() => configure(actors.owner, change));
      await expect(
        runDailyDigest({ ...schedulerDatabase, user }, clock, runtime),
      ).resolves.toMatchObject({ accepted: 0 });
      expect(send).not.toHaveBeenCalled();
      expect(await readRun()).toBeNull();
    },
  );

  test("records an empty digest without sending and checks again on the next business date", async () => {
    await configure(actors.owner);
    const { send, runtime } = mailer();
    await expect(
      runDailyDigest(schedulerDatabase, clock, runtime),
    ).resolves.toMatchObject({ empty: 1, accepted: 0 });
    expect(await readRun()).toMatchObject({
      ok: true,
      details: { state: "empty" },
    });
    await dueTask();
    await expect(
      runDailyDigest(schedulerDatabase, clock, runtime),
    ).resolves.toMatchObject({ empty: 0, accepted: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(
      await database.notification.count({
        where: { userId: actors.owner.id },
      }),
    ).toBe(0);

    const nextDate = "2026-10-29";
    const next = fixedClock(deadlineInstant(nextDate, "10:00"));
    await expect(
      runDailyDigest(schedulerDatabase, next, runtime),
    ).resolves.toMatchObject({ date: nextDate, accepted: 1 });
    expect(send).toHaveBeenCalledTimes(1);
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
    const { send, runtime } = mailer();
    const inserted = await database.holiday.createMany({
      data: [holiday],
      skipDuplicates: true,
    });
    try {
      for (const excluded of [holidayDate, "2026-10-30", "2026-10-31"]) {
        const at = fixedClock(deadlineInstant(excluded, "10:00"));
        await expect(
          runDailyDigest(schedulerDatabase, at, runtime),
        ).resolves.toMatchObject({
          date: excluded,
          workingDay: false,
          accepted: 0,
        });
      }
      expect(send).not.toHaveBeenCalled();
      expect(await database.jobRun.count({ where: runFilter })).toBe(0);
    } finally {
      if (inserted.count) await database.holiday.deleteMany({ where: holiday });
    }
  });

  test.each([
    { code: "TOKEN_UNAVAILABLE", delay: undefined, retryMinutes: 5 },
    { code: "THROTTLED", delay: 12 * 60_000, retryMinutes: 12 },
  ] as const)(
    "retries $code after the applicable waiting period",
    async ({ code, delay, retryMinutes }) => {
      await configure(actors.owner);
      await dueTask();
      const { send, runtime } = mailer();
      send.mockResolvedValueOnce({
        status: "retryable",
        code,
        ...(delay === undefined ? {} : { retryAfterMs: delay }),
      });
      const retryAt = new Date(instant.getTime() + retryMinutes * 60_000);
      await expect(
        runDailyDigest(schedulerDatabase, clock, runtime),
      ).resolves.toMatchObject({ retryable: 1, accepted: 0 });
      expect(await readRun()).toMatchObject({
        ok: false,
        details: { state: "retryable", code, retryAt: retryAt.toISOString() },
      });
      expect(
        await database.notification.count({
          where: { userId: actors.owner.id },
        }),
      ).toBe(0);

      const tooSoon = fixedClock(new Date(retryAt.getTime() - 1));
      await expect(
        runDailyDigest(schedulerDatabase, tooSoon, runtime),
      ).resolves.toMatchObject({ retryable: 0, accepted: 0 });
      expect(send).toHaveBeenCalledTimes(1);

      await expect(
        runDailyDigest(schedulerDatabase, fixedClock(retryAt), runtime),
      ).resolves.toMatchObject({ accepted: 1 });
      expect(send).toHaveBeenCalledTimes(2);
      expect(await database.jobRun.count({ where: runFilter })).toBe(1);
      expect(
        await database.notification.count({
          where: { userId: actors.owner.id, type: "DAILY_DIGEST" },
        }),
      ).toBe(1);
    },
  );

  test("starts Retry-After at the provider's response time", async () => {
    await configure(actors.owner);
    await dueTask();
    const { send, runtime } = mailer();
    const retryAfterMs = 10 * 60_000;
    const responseTime = new Date(instant.getTime() + 15_000);
    let simulatedNow = instant;
    const progressingClock = { now: () => simulatedNow };
    send.mockImplementationOnce(async () => {
      simulatedNow = responseTime;
      return { status: "retryable", code: "THROTTLED", retryAfterMs };
    });
    await expect(
      runDailyDigest(schedulerDatabase, progressingClock, runtime),
    ).resolves.toMatchObject({ retryable: 1, accepted: 0 });
    const retryAt = new Date(responseTime.getTime() + retryAfterMs);
    expect(await readRun()).toMatchObject({
      startedAt: instant,
      finishedAt: responseTime,
      details: { state: "retryable", retryAt: retryAt.toISOString() },
    });

    simulatedNow = new Date(instant.getTime() + retryAfterMs);
    await expect(
      runDailyDigest(schedulerDatabase, progressingClock, runtime),
    ).resolves.toMatchObject({ accepted: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    simulatedNow = retryAt;
    await expect(
      runDailyDigest(schedulerDatabase, progressingClock, runtime),
    ).resolves.toMatchObject({ accepted: 1 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  test("retries a content read that fails before the mailer is called", async () => {
    await configure(actors.owner);
    await dueTask();
    const failingContent = fixtures.wrappedTransactions(
      (transaction) =>
        new Proxy(transaction, {
          get(target, property, receiver) {
            if (property === "task") {
              return new Proxy(target.task, {
                get(task, field, taskReceiver) {
                  if (field === "findMany") {
                    return () => {
                      throw new Error("Synthetic task read failure.");
                    };
                  }
                  return Reflect.get(task, field, taskReceiver);
                },
              });
            }
            return Reflect.get(target, property, receiver);
          },
        }),
    );
    const { send, runtime } = mailer();
    await expect(
      runDailyDigest(
        { ...schedulerDatabase, ...failingContent },
        clock,
        runtime,
      ),
    ).resolves.toMatchObject({ retryable: 1, accepted: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(await readRun()).toMatchObject({
      ok: false,
      details: {
        state: "retryable",
        code: "CONTENT_UNAVAILABLE",
        retryAt: new Date(instant.getTime() + 5 * 60_000).toISOString(),
      },
    });
  });

  test.each([
    { status: "unknown", code: "ACCEPTANCE_UNKNOWN" },
    { status: "rejected", code: "PROVIDER_REJECTED" },
  ] as const)("records $status without an automatic resend", async (result) => {
    const { status, code } = result;
    await configure(actors.owner);
    await dueTask();
    const { send, runtime } = mailer();
    send.mockResolvedValueOnce(result);
    await expect(
      runDailyDigest(schedulerDatabase, clock, runtime),
    ).resolves.toMatchObject({ [status]: 1, accepted: 0 });
    await expect(
      runDailyDigest(
        schedulerDatabase,
        fixedClock(new Date(instant.getTime() + 30 * 60_000)),
        runtime,
      ),
    ).resolves.toMatchObject({ [status]: 0, accepted: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await readRun()).toMatchObject({
      ok: false,
      details: { state: status, code },
    });
    expect(
      await database.notification.count({
        where: { userId: actors.owner.id },
      }),
    ).toBe(0);
  });

  test("does not resend after the transport throws", async () => {
    await configure(actors.owner);
    await dueTask();
    const { send, runtime } = mailer();
    send.mockRejectedValueOnce(new Error("Synthetic connection interruption."));
    await expect(
      runDailyDigest(schedulerDatabase, clock, runtime),
    ).resolves.toMatchObject({ unknown: 1, accepted: 0 });
    await runDailyDigest(schedulerDatabase, clock, runtime);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await readRun()).toMatchObject({
      ok: false,
      details: { state: "unknown", code: "ACCEPTANCE_UNKNOWN" },
    });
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
