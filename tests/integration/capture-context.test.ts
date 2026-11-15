import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { captureContextDtoSchema } from "../../src/lib/capture-context";
import { fixedClock } from "../../src/lib/clock";
import { calendarDateToStorage } from "../../src/lib/time";
import { getCaptureContext } from "../../src/server/services/capture-context";
import {
  clock,
  instant,
  roles,
  roleNames,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("capture-context");
const { database, prefix, fixtureTask, fixtureProject, withSetting } = fixtures;
const ownedHolidays = new Set<string>();
let actors: TaskActors;
beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
async function cleanup() {
  await fixtures.cleanup();
  if (ownedHolidays.size)
    await database.holiday.deleteMany({
      where: {
        date: { in: [...ownedHolidays].map(calendarDateToStorage) },
        nameEn: prefix,
      },
    });
  ownedHolidays.clear();
}
afterEach(cleanup);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await database.$disconnect();
  }
});
const ownLoad = (
  result: Awaited<ReturnType<typeof getCaptureContext>>,
  id: string,
) => result.users.find((user) => user.id === id)?.workloadCount;
async function holiday(date: string) {
  const stored = calendarDateToStorage(date);
  if (!(await database.holiday.findUnique({ where: { date: stored } }))) {
    await database.holiday.create({
      data: { date: stored, nameEn: prefix, nameAr: "عطلة تجريبية" },
    });
    ownedHolidays.add(date);
  }
}

describe("capture context on isolated PostgreSQL", () => {
  test.each(roles)(
    "%s receives minimal active candidates and an explicit clock",
    async (role) => {
      const actor = actors[roleNames[role]];
      const active = await fixtureProject();
      const archived = await fixtureProject("ARCHIVED");
      await database.user.update({
        where: { id: actors.outsider.id },
        data: { active: false },
      });
      await holiday("2026-10-29");
      const result = await getCaptureContext(database, actor, clock);
      expect(captureContextDtoSchema.safeParse(result).success).toBe(true);
      expect(result).toMatchObject({
        currentUserId: actor.id,
        now: instant.toISOString(),
        today: "2026-10-28",
      });
      expect(result.users.some(({ id }) => id === actor.id)).toBe(true);
      expect(result.users.some(({ id }) => id === actors.outsider.id)).toBe(
        false,
      );
      expect(result.projects.find(({ id }) => id === active.id)).toEqual({
        id: active.id,
        name: active.name,
        status: "ACTIVE",
      });
      expect(result.projects.some(({ id }) => id === archived.id)).toBe(false);
      expect(result.holidays).toContain("2026-10-29");
      expect(result.holidays).toEqual([...result.holidays].sort());
      for (const user of result.users)
        expect(Object.keys(user).sort()).toEqual([
          "id",
          "nameAr",
          "nameEn",
          "workloadCount",
        ]);
      for (const project of result.projects)
        expect(Object.keys(project).sort()).toEqual(["id", "name", "status"]);
      expect(result).not.toHaveProperty("tasks");
    },
  );

  test("self counts include own private work; unauthorized colleague hints are null rather than zero", async () => {
    await fixtureTask({ ownerId: actors.owner.id });
    await fixtureTask({ ownerId: actors.owner.id, isPrivate: true });
    await fixtureTask({ ownerId: actors.reviewer.id });
    await fixtureTask({ ownerId: actors.reviewer.id, isPrivate: true });
    const owner = await getCaptureContext(database, actors.owner, clock);
    expect(ownLoad(owner, actors.owner.id)).toBe(2);
    expect(ownLoad(owner, actors.reviewer.id)).toBeNull();
    expect(ownLoad(owner, actors.creator.id)).toBeNull();
    const reviewer = await getCaptureContext(database, actors.reviewer, clock);
    expect(ownLoad(reviewer, actors.reviewer.id)).toBe(2);
    expect(ownLoad(reviewer, actors.owner.id)).toBeNull();
    const creator = await getCaptureContext(database, actors.creator, clock);
    expect(ownLoad(creator, actors.creator.id)).toBe(0);
  });

  test.each(["manager", "executive", "admin"] as const)(
    "%s sees public colleague load but never another owner's private workload",
    async (persona) => {
      await fixtureTask({ ownerId: actors.owner.id });
      await fixtureTask({ ownerId: actors.owner.id, status: "IN_PROGRESS" });
      await fixtureTask({
        ownerId: actors.owner.id,
        isPrivate: true,
        dueDate: calendarDateToStorage("2026-10-01"),
      });
      await fixtureTask({ ownerId: actors[persona].id, isPrivate: true });
      const result = await getCaptureContext(database, actors[persona], clock);
      expect(ownLoad(result, actors.owner.id)).toBe(2);
      expect(ownLoad(result, actors[persona].id)).toBe(1);
      expect(ownLoad(result, actors.reviewer.id)).toBe(0);
    },
  );

  test("the due-this-week/overdue union counts each open accepted task once", async () => {
    await fixtureTask({ dueDate: calendarDateToStorage("2026-10-25") });
    await fixtureTask({
      dueDate: calendarDateToStorage("2026-10-24"),
      status: "IN_REVIEW",
    });
    await fixtureTask({
      dueDate: calendarDateToStorage("2026-10-29"),
      status: "IN_PROGRESS",
    });
    await fixtureTask({ dueDate: calendarDateToStorage("2026-11-01") });
    for (const acceptance of ["PENDING", "DECLINED"] as const)
      await fixtureTask({
        acceptance,
        dueDate: calendarDateToStorage("2026-10-01"),
      });
    for (const status of ["DONE", "DROPPED"] as const)
      await fixtureTask({
        status,
        dueDate: calendarDateToStorage("2026-10-01"),
      });
    await fixtureTask({ dueDate: null });
    expect(
      ownLoad(
        await getCaptureContext(database, actors.owner, clock),
        actors.owner.id,
      ),
    ).toBe(3);
  });

  test("Friday/Saturday use the next work week and precise effective deadlines", async () => {
    await fixtureTask({ dueDate: calendarDateToStorage("2026-11-01") });
    await fixtureTask({ dueDate: calendarDateToStorage("2026-11-05") });
    await fixtureTask({ dueDate: calendarDateToStorage("2026-11-08") });
    await fixtureTask({
      dueDate: calendarDateToStorage("2026-10-30"),
      dueTime: "10:00",
    });
    await fixtureTask({
      dueDate: calendarDateToStorage("2026-10-30"),
      dueTime: "09:59",
    });
    await fixtureTask({
      dueDate: calendarDateToStorage("2026-10-30"),
      dueTime: null,
    });
    const friday = await getCaptureContext(
      database,
      actors.owner,
      fixedClock(new Date("2026-10-30T07:00:00.000Z")),
    );
    expect(friday.today).toBe("2026-10-30");
    expect(ownLoad(friday, actors.owner.id)).toBe(3);
    const atDefault = await getCaptureContext(
      database,
      actors.owner,
      fixedClock(new Date("2026-10-30T20:59:00.000Z")),
    );
    expect(ownLoad(atDefault, actors.owner.id)).toBe(4);
    const afterDefault = await getCaptureContext(
      database,
      actors.owner,
      fixedClock(new Date("2026-10-30T20:59:00.001Z")),
    );
    expect(ownLoad(afterDefault, actors.owner.id)).toBe(5);
    const saturday = await getCaptureContext(
      database,
      actors.owner,
      fixedClock(new Date("2026-10-31T07:00:00.000Z")),
    );
    expect(saturday.today).toBe("2026-10-31");
    expect(ownLoad(saturday, actors.owner.id)).toBe(5);
  });

  test("Bahrain day rollover and holidays do not move the work-week anchors", async () => {
    await holiday("2026-11-01");
    await fixtureTask({ dueDate: calendarDateToStorage("2026-10-29") });
    await fixtureTask({ dueDate: calendarDateToStorage("2026-10-30") });
    await fixtureTask({ dueDate: calendarDateToStorage("2026-11-01") });
    const result = await getCaptureContext(
      database,
      actors.owner,
      fixedClock(new Date("2026-10-29T21:05:00.000Z")),
    );
    expect(result.today).toBe("2026-10-30");
    expect(result.holidays).toContain("2026-11-01");
    expect(ownLoad(result, actors.owner.id)).toBe(2);
  });

  test("fresh stored role and active state govern every lookup and count", async () => {
    await fixtureTask({ ownerId: actors.owner.id, isPrivate: true });
    await fixtureTask({ ownerId: actors.reviewer.id });
    await database.user.update({
      where: { id: actors.admin.id },
      data: { role: "MEMBER" },
    });
    expect(
      ownLoad(
        await getCaptureContext(database, actors.admin, clock),
        actors.reviewer.id,
      ),
    ).toBeNull();
    await database.user.update({
      where: { id: actors.owner.id },
      data: { role: "MANAGER" },
    });
    const upgraded = await getCaptureContext(database, actors.owner, clock);
    expect(ownLoad(upgraded, actors.reviewer.id)).toBe(1);
    expect(ownLoad(upgraded, actors.owner.id)).toBe(1);
    await database.user.update({
      where: { id: actors.owner.id },
      data: { active: false },
    });
    await expect(
      getCaptureContext(database, actors.owner, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      getCaptureContext(database, null, clock),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await expect(
      getCaptureContext(
        database,
        { ...actors.owner, id: `${prefix}-missing` },
        clock,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("Undo settings use a missing-only default and reject malformed or overflowing delays", async () => {
    await withSetting("undo.windowSeconds", undefined, async () => {
      expect(
        (await getCaptureContext(database, actors.owner, clock))
          .undoWindowSeconds,
      ).toBe(5);
    });
    for (const value of [0, 15, 2_147_483])
      await withSetting("undo.windowSeconds", value, async () => {
        expect(
          (await getCaptureContext(database, actors.owner, clock))
            .undoWindowSeconds,
        ).toBe(value);
      });
    for (const value of [
      -1,
      0.5,
      "5",
      {},
      [],
      true,
      2_147_484,
    ] satisfies Prisma.InputJsonValue[])
      await withSetting("undo.windowSeconds", value, async () => {
        await expect(
          getCaptureContext(database, actors.owner, clock),
        ).rejects.toMatchObject({ code: "UNAVAILABLE" });
      });
  });

  test("read-only context leaves task and audit tables unchanged", async () => {
    const task = await fixtureTask({ isPrivate: true });
    const beforeTask = await database.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    const beforeActivity = await database.activity.count();
    await getCaptureContext(database, actors.owner, clock);
    expect(
      await database.task.findUniqueOrThrow({ where: { id: task.id } }),
    ).toEqual(beforeTask);
    expect(await database.activity.count()).toBe(beforeActivity);
    await expect(
      getCaptureContext(database, actors.owner, {
        now: () => new Date("invalid"),
      }),
    ).rejects.toThrow(RangeError);
  });
});
