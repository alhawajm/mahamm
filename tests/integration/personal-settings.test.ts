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
import { runDailyDigest } from "../../src/server/jobs/daily-digest";
import {
  getOwnPersonalSettings,
  updateOwnPersonalSettings,
} from "../../src/server/services/personal-settings";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("personal-settings");
const { database, prefix } = fixtures;
const date = "2026-10-28";
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.jobRun.deleteMany({
    where: { runKey: { startsWith: `digest:in-app:${prefix}` } },
  });
  await fixtures.cleanup();
  await database.department.deleteMany({ where: { id: prefix } });
});
afterAll(fixtures.dispose);

test("returns only the profile presentation and the account's current delivery settings", async () => {
  const department = await database.department.create({
    data: { id: prefix, slug: prefix, nameEn: "Technology", nameAr: "التقنية" },
  });
  const stored = await database.user.update({
    where: { id: actors.owner.id },
    data: { departmentId: department.id, nameAr: "موظف تجريبي" },
  });
  await expect(getOwnPersonalSettings(database, actors.owner)).resolves.toEqual(
    {
      profile: {
        nameEn: stored.nameEn,
        nameAr: stored.nameAr,
        department: { nameEn: department.nameEn, nameAr: department.nameAr },
      },
      digestEnabled: true,
      digestTime: "07:30",
      quietStart: "19:00",
      quietEnd: "07:00",
    },
  );
  await expect(
    getOwnPersonalSettings(database, actors.outsider),
  ).resolves.toMatchObject({
    profile: { nameEn: actors.outsider.nameEn, nameAr: null, department: null },
  });
});

test("persists only supplied fields and updatedAt without modifying presentation or another account", async () => {
  const stored = await database.user.update({
    where: { id: actors.owner.id },
    data: {
      locale: "ar",
      theme: "DARK",
      notificationPrefs: { REQUEST_RECEIVED: { push: false } },
    },
  });
  const patch = {
    digestEnabled: false,
    digestTime: "09:15",
    quietStart: "22:00",
    quietEnd: "06:00",
  };
  await expect(
    updateOwnPersonalSettings(database, actors.owner, patch, clock),
  ).resolves.toEqual({
    profile: { nameEn: stored.nameEn, nameAr: stored.nameAr, department: null },
    ...patch,
  });
  expect(
    await database.user.findUniqueOrThrow({ where: { id: stored.id } }),
  ).toEqual({ ...stored, ...patch, updatedAt: instant });
  expect(
    await database.user.findUniqueOrThrow({
      where: { id: actors.outsider.id },
    }),
  ).toEqual(actors.outsider);
  await expect(
    updateOwnPersonalSettings(
      database,
      actors.owner,
      { quietEnd: "06:30" },
      clock,
    ),
  ).resolves.toMatchObject({ ...patch, quietEnd: "06:30" });
});

test("preserves disjoint changes when two saves overlap", async () => {
  await Promise.all([
    updateOwnPersonalSettings(
      database,
      actors.owner,
      { digestEnabled: false },
      clock,
    ),
    updateOwnPersonalSettings(
      database,
      actors.owner,
      { quietEnd: "08:00" },
      clock,
    ),
  ]);
  await expect(
    getOwnPersonalSettings(database, actors.owner),
  ).resolves.toMatchObject({
    digestEnabled: false,
    digestTime: "07:30",
    quietStart: "19:00",
    quietEnd: "08:00",
  });
});

test("denies anonymous, invalid and stale inactive actors without changing the account", async () => {
  await expect(getOwnPersonalSettings(database, null)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await expect(
    getOwnPersonalSettings(database, { ...actors.owner, active: false }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    getOwnPersonalSettings(database, {
      ...actors.owner,
      id: `${prefix}-missing`,
    }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  const inactive = await database.user.update({
    where: { id: actors.owner.id },
    data: { active: false },
  });
  await expect(
    getOwnPersonalSettings(database, actors.owner),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    updateOwnPersonalSettings(
      database,
      actors.owner,
      { digestTime: "08:00" },
      clock,
    ),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(
    await database.user.findUniqueOrThrow({ where: { id: inactive.id } }),
  ).toEqual(inactive);
});

test("rejects invalid or immutable fields and rolls back when the saved state cannot produce a valid response", async () => {
  await expect(
    updateOwnPersonalSettings(
      database,
      actors.owner,
      { nameEn: "Changed" },
      clock,
    ),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(
    updateOwnPersonalSettings(
      database,
      actors.owner,
      { digestEnabled: false },
      { now: () => new Date(NaN) },
    ),
  ).rejects.toThrow(RangeError);
  const stored = await database.user.update({
    where: { id: actors.owner.id },
    data: { digestTime: "25:00" },
  });
  await expect(
    updateOwnPersonalSettings(
      database,
      actors.owner,
      { quietEnd: "08:00" },
      clock,
    ),
  ).rejects.toMatchObject({ code: "UNAVAILABLE" });
  expect(
    await database.user.findUniqueOrThrow({ where: { id: stored.id } }),
  ).toEqual(stored);
  await expect(
    updateOwnPersonalSettings(
      database,
      actors.owner,
      { digestTime: "07:30" },
      clock,
    ),
  ).resolves.toMatchObject({ digestTime: "07:30" });
});

test("applies saved digest settings on the next eligible tick and preserves an existing daily reminder", async () => {
  const actor = actors.owner;
  const schedulerDatabase = {
    ...fixtures.wrappedTransactions((transaction) => transaction),
    holiday: database.holiday,
    user: new Proxy(database.user, {
      get(target, property, receiver) {
        if (property === "findMany") {
          return (args: Prisma.UserFindManyArgs) =>
            target.findMany({
              ...args,
              where: { ...args.where, id: actor.id },
            });
        }
        return Reflect.get(target, property, receiver);
      },
    }),
  };
  const at = (time: string) => fixedClock(deadlineInstant(date, time));
  const noticeKey = `digest:in-app:${actor.id}:${date}`;
  await fixtures.fixtureTask({ dueDate: calendarDateToStorage(date) });

  await updateOwnPersonalSettings(
    database,
    actor,
    { digestEnabled: false },
    clock,
  );
  await expect(
    runDailyDigest(schedulerDatabase, at("10:10")),
  ).resolves.toMatchObject({ notified: 0, empty: 0, failed: 0 });
  await updateOwnPersonalSettings(
    database,
    actor,
    { digestEnabled: true, digestTime: "10:20" },
    at("10:11"),
  );
  await expect(
    runDailyDigest(schedulerDatabase, at("10:19")),
  ).resolves.toMatchObject({ notified: 0, empty: 0, failed: 0 });
  await expect(
    runDailyDigest(schedulerDatabase, at("10:20")),
  ).resolves.toMatchObject({ notified: 1, failed: 0 });
  await updateOwnPersonalSettings(
    database,
    actor,
    { digestTime: "10:30" },
    at("10:25"),
  );
  await expect(
    runDailyDigest(schedulerDatabase, at("10:30")),
  ).resolves.toMatchObject({ notified: 0, empty: 0, failed: 0 });
  expect(
    await database.notification.findMany({
      where: { userId: actor.id, type: "DAILY_DIGEST" },
    }),
  ).toEqual([
    expect.objectContaining({
      dedupeKey: noticeKey,
      createdAt: at("10:20").now(),
    }),
  ]);
});
