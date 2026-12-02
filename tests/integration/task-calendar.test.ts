import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { fixedClock } from "../../src/lib/clock";
import { taskCalendarSchema } from "../../src/lib/task-calendar";
import { calendarDateToStorage } from "../../src/lib/time";
import { readTaskCalendar } from "../../src/server/services/task-calendar";
import { clock, taskFixtures, type TaskActors } from "../helpers/task-fixtures";

const fixtures = taskFixtures("task-calendar");
const { database, fixtureProject, fixtureTask } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("returns only the requested month, including its exact edges, timed and untimed future work and holidays", async () => {
  const project = await fixtureProject();
  const januaryFirst = calendarDateToStorage("2027-01-01");
  const [untimed, timed, done] = await Promise.all([
    fixtureTask({ dueDate: januaryFirst }),
    fixtureTask({
      dueDate: januaryFirst,
      dueTime: "09:15",
      projectId: project.id,
    }),
    fixtureTask({
      dueDate: calendarDateToStorage("2027-01-31"),
      status: "DONE",
    }),
  ]);
  const earlier = await fixtureTask({
    dueDate: calendarDateToStorage("2026-09-30"),
    status: "DONE",
  });
  await Promise.all([
    fixtureTask({ dueDate: calendarDateToStorage("2026-12-31") }),
    fixtureTask({ dueDate: calendarDateToStorage("2027-02-01") }),
    fixtureTask({ dueDate: januaryFirst, status: "DROPPED" }),
    fixtureTask({ dueDate: januaryFirst, acceptance: "PENDING" }),
    fixtureTask({ dueDate: januaryFirst, acceptance: "DECLINED" }),
    fixtureTask({ dueDate: null }),
  ]);
  const holiday = await database.holiday.create({
    data: {
      date: calendarDateToStorage("2027-01-08"),
      nameEn: "Calendar fixture",
      nameAr: "عطلة للاختبار",
    },
  });
  try {
    const calendar = taskCalendarSchema.parse(
      await readTaskCalendar(database, actors.owner, "2027-01", clock),
    );
    expect(calendar).toMatchObject({
      actorId: actors.owner.id,
      today: "2026-10-28",
      month: "2027-01",
    });
    expect(calendar.holidays).toContain("2027-01-08");
    expect(calendar.tasks.map(({ id }) => id)).toEqual([
      timed.id,
      untimed.id,
      done.id,
    ]);
    expect(calendar.tasks[0]).toEqual({
      id: timed.id,
      title: timed.title,
      dueDate: "2027-01-01",
      dueTime: "09:15",
      status: "TODO",
      isPrivate: false,
      project: { name: project.name },
    });
    const september = await readTaskCalendar(
      database,
      actors.owner,
      "2026-09",
      clock,
    );
    expect(september.tasks.map(({ id }) => id)).toEqual([earlier.id]);
  } finally {
    await database.holiday.delete({ where: { date: holiday.date } });
  }
});

test("defaults to the Bahrain month and isolates private and shared tasks by owner even for admins", async () => {
  const bahrainMidnight = fixedClock(new Date("2026-10-31T21:00:00Z"));
  const dueDate = calendarDateToStorage("2026-11-01");
  const [ownPrivate, colleaguePrivate] = await Promise.all([
    fixtureTask({
      dueDate,
      ownerId: actors.admin.id,
      creatorId: actors.admin.id,
      requesterId: actors.admin.id,
      isPrivate: true,
    }),
    fixtureTask({
      dueDate,
      creatorId: actors.owner.id,
      requesterId: actors.owner.id,
      isPrivate: true,
    }),
  ]);
  await fixtureTask({
    dueDate,
    ownerId: actors.outsider.id,
    requesterId: actors.admin.id,
  });
  const admin = await readTaskCalendar(
    database,
    actors.admin,
    undefined,
    bahrainMidnight,
  );
  expect(admin).toMatchObject({ today: "2026-11-01", month: "2026-11" });
  expect(admin.tasks.map(({ id, isPrivate }) => [id, isPrivate])).toEqual([
    [ownPrivate.id, true],
  ]);
  const owner = await readTaskCalendar(
    database,
    actors.owner,
    undefined,
    bahrainMidnight,
  );
  expect(owner.tasks.map(({ id }) => id)).toEqual([colleaguePrivate.id]);
  await expect(
    readTaskCalendar(database, null, undefined, clock),
  ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  await database.user.update({
    where: { id: actors.admin.id },
    data: { active: false },
  });
  await expect(
    readTaskCalendar(database, actors.admin, undefined, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});
