import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { fixedClock } from "../../src/lib/clock";
import { overviewAttentionSchema } from "../../src/lib/overview-attention";
import { calendarDateToStorage } from "../../src/lib/time";
import { readOverviewAttention } from "../../src/server/services/overview-attention";
import {
  before,
  clock,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("overview-attention");
const { database, fixtureTask, fixtureProject, withSetting } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("checks management access using the current authenticated record", async () => {
  await expect(
    readOverviewAttention(database, null, clock),
  ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  await expect(
    readOverviewAttention(database, actors.owner, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  for (const actor of [actors.manager, actors.executive, actors.admin]) {
    const data = overviewAttentionSchema.parse(
      await readOverviewAttention(database, actor, clock),
    );
    expect(data.actorId).toBe(actor.id);
    expect(data.today).toBe("2026-10-28");
    expect(data.updatedAt).toBe("2026-10-28T07:00:00.000Z");
  }
  await database.user.update({
    where: { id: actors.admin.id },
    data: { active: false },
  });
  await expect(
    readOverviewAttention(database, actors.admin, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});

test("projects only the five earliest visible exceptions, including no private work", async () => {
  const project = await fixtureProject();
  const date = calendarDateToStorage("2010-10-24");
  const early = await fixtureTask({
    dueDate: date,
    dueTime: "08:00",
    projectId: project.id,
  });
  const middle = await fixtureTask({
    dueDate: date,
    dueTime: "13:00",
    status: "IN_PROGRESS",
  });
  const later = await fixtureTask({ dueDate: date, status: "IN_REVIEW" });
  const tiedDate = calendarDateToStorage("2010-10-25");
  const ties = await Promise.all([
    fixtureTask({ dueDate: tiedDate }),
    fixtureTask({ dueDate: tiedDate }),
  ]);
  await fixtureTask({ dueDate: calendarDateToStorage("2010-10-26") });

  const preceding = { dueDate: calendarDateToStorage("2010-10-21") };
  await Promise.all([
    fixtureTask({
      ...preceding,
      isPrivate: true,
      ownerId: actors.manager.id,
      creatorId: actors.manager.id,
    }),
    fixtureTask({
      ...preceding,
      isPrivate: true,
      ownerId: actors.owner.id,
      creatorId: actors.owner.id,
    }),
    fixtureTask({ ...preceding, acceptance: "PENDING" }),
    fixtureTask({ ...preceding, acceptance: "DECLINED" }),
    fixtureTask({ ...preceding, status: "DROPPED" }),
    fixtureTask({ ...preceding, status: "DONE", completedAt: before }),
    fixtureTask({ ...preceding, createdAt: new Date("2026-10-29T06:00:00Z") }),
  ]);

  const data = overviewAttentionSchema.parse(
    await readOverviewAttention(database, actors.manager, clock),
  );
  expect(data.tasks.map(({ id }) => id)).toEqual([
    early.id,
    middle.id,
    later.id,
    ...ties.map(({ id }) => id).sort(),
  ]);
  expect(data.tasks[0]).toEqual({
    id: early.id,
    title: early.title,
    dueDate: "2010-10-24",
    dueTime: "08:00",
    owner: {
      id: actors.owner.id,
      nameEn: actors.owner.nameEn,
      nameAr: null,
      active: true,
    },
    requesterId: actors.requester.id,
    project: { id: project.id, name: project.name },
    daysLate: expect.any(Number),
    canHandOver: true,
    revision: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
});

test("uses the current escalation threshold and subtracts existing holidays", async () => {
  const task = await fixtureTask({
    dueDate: calendarDateToStorage("2010-10-24"),
  });
  const holiday = calendarDateToStorage("2010-11-01");
  const upcoming = calendarDateToStorage("2090-11-02");
  const original = await database.holiday.findMany({
    where: { date: { in: [holiday, upcoming] } },
  });
  expect(original).toHaveLength(0);
  const threshold = "overdue.escalateAfterWD";
  try {
    await withSetting(threshold, 0, async () => {
      const baseline = await readOverviewAttention(
        database,
        actors.manager,
        clock,
      );
      const beforeHoliday = baseline.tasks.find(
        ({ id }) => id === task.id,
      )?.daysLate;
      if (beforeHoliday === undefined)
        throw new Error("Fixture needs to be among the oldest tasks.");
      await database.holiday.createMany({
        data: [
          { date: holiday, nameEn: "Overview fixture", nameAr: "عطلة اختبار" },
          { date: upcoming, nameEn: "Upcoming fixture", nameAr: "عطلة مقبلة" },
        ],
      });
      await withSetting(threshold, beforeHoliday, async () => {
        const excluded = await readOverviewAttention(
          database,
          actors.manager,
          clock,
        );
        expect(excluded.tasks.some(({ id }) => id === task.id)).toBe(false);
      });
      await withSetting(threshold, beforeHoliday - 1, async () => {
        const included = await readOverviewAttention(
          database,
          actors.manager,
          clock,
        );
        expect(included.tasks.find(({ id }) => id === task.id)?.daysLate).toBe(
          beforeHoliday - 1,
        );
        expect(included.holidays).toEqual(
          expect.arrayContaining(["2010-11-01", "2090-11-02"]),
        );
      });
    });
  } finally {
    await database.holiday.deleteMany({
      where: { date: { in: [holiday, upcoming] } },
    });
  }
});

test("requires a deadline to have passed even when escalation is set to zero", async () => {
  const fixedNow = fixedClock(new Date("2005-01-19T07:00:00Z"));
  const createdAt = new Date("2005-01-19T05:00:00Z");
  const dueDate = calendarDateToStorage("2005-01-19");
  const pastDue = await fixtureTask({ dueDate, dueTime: "09:59", createdAt });
  await fixtureTask({ dueDate, dueTime: "10:00", createdAt });
  await fixtureTask({ dueDate, dueTime: "10:01", createdAt });
  await fixtureTask({ dueDate, createdAt });
  await withSetting("overdue.escalateAfterWD", 0, async () => {
    const data = await readOverviewAttention(
      database,
      actors.manager,
      fixedNow,
    );
    expect(data.tasks.map(({ id, daysLate }) => ({ id, daysLate }))).toEqual([
      { id: pastDue.id, daysLate: 0 },
    ]);
  });
});
