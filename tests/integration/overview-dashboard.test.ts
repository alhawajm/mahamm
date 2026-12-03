import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import {
  overviewDashboardSchema,
  overviewTileDataSchema,
  type OverviewTile,
} from "../../src/lib/overview-dashboard";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  readOverviewDashboard,
  readOverviewTile,
} from "../../src/server/services/overview-dashboard";
import {
  before,
  clock,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("overview-dashboard");
const { database, fixtureTask, fixtureProject } = fixtures;
const previousWeekDone = new Date("2026-10-22T07:00:00.000Z");
const todayDone = new Date("2026-10-28T06:30:00.000Z");
const startInPriorWeek = new Date("2026-10-19T06:00:00.000Z");
let actors: TaskActors;

beforeAll(fixtures.connect);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

async function overview() {
  return overviewDashboardSchema.parse(
    await readOverviewDashboard(database, actors.manager, clock),
  );
}

async function tile(name: OverviewTile) {
  return overviewTileDataSchema.parse(
    await readOverviewTile(database, actors.manager, name, clock),
  );
}

test("matching tile drill-downs use one scope for totals, Bahrain reporting periods and recorded deadlines", async () => {
  const ownCompleted = await fixtureTask({
    ownerId: actors.manager.id,
    isPrivate: true,
    status: "DONE",
    completedAt: todayDone,
  });
  const visibleLastWeek = await fixtureTask({
    status: "DONE",
    createdAt: startInPriorWeek,
    completedAt: previousWeekDone,
    dueDate: calendarDateToStorage("2026-10-19"),
    dueTime: "08:00",
  });
  await database.activity.create({
    data: {
      type: "STATUS_CHANGED",
      taskId: visibleLastWeek.id,
      createdAt: previousWeekDone,
      data: {
        to: "DONE",
        completion: {
          ownerId: actors.owner.id,
          deadlineAt: "2026-10-22T07:00:00.000Z",
        },
      },
    },
  });
  const unknownDeadline = await fixtureTask({
    status: "DONE",
    createdAt: startInPriorWeek,
    completedAt: previousWeekDone,
    dueDate: null,
  });
  const lateLastWeek = await fixtureTask({
    status: "DONE",
    createdAt: startInPriorWeek,
    completedAt: previousWeekDone,
    dueDate: calendarDateToStorage("2026-10-22"),
    dueTime: "09:59",
  });
  const weekend = await fixtureTask({
    status: "DONE",
    createdAt: startInPriorWeek,
    completedAt: new Date("2026-10-23T07:00:00.000Z"),
  });
  const futureCompletion = await fixtureTask({
    status: "DONE",
    completedAt: new Date("2026-10-28T07:01:00.000Z"),
  });
  const otherPrivate = await fixtureTask({
    isPrivate: true,
    status: "DONE",
    completedAt: todayDone,
  });
  const declined = await fixtureTask({
    acceptance: "DECLINED",
  });
  const late = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-28"),
    dueTime: "09:59",
    isBlocked: true,
    blockedSince: before,
    ownerId: actors.outsider.id,
  });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  const exactlyDue = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-28"),
    dueTime: "10:00",
  });
  const unaccepted = await fixtureTask({
    acceptance: "PENDING",
    dueDate: calendarDateToStorage("2026-10-27"),
    isBlocked: true,
    blockedSince: before,
  });
  const privateLate = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-27"),
    isPrivate: true,
    isBlocked: true,
    blockedSince: before,
  });

  const result = await overview();
  const done = await tile("done");
  const onTime = await tile("onTime");
  const lateNow = await tile("late");
  const blocked = await tile("blocked");
  expect(result.tiles.doneThisWeek).toBe(done.tasks.length);
  expect(result.tiles.onTime.completed).toBe(onTime.tasks.length);
  expect(result.tiles.onTime.onTime).toBe(
    onTime.tasks.filter(({ onTime: status }) => status === "ON_TIME").length,
  );
  expect(result.tiles.lateNow).toBe(lateNow.tasks.length);
  expect(result.tiles.blockedNow).toBe(blocked.tasks.length);

  const doneIds = done.tasks.map(({ id }) => id);
  const onTimeIds = onTime.tasks.map(({ id }) => id);
  const lateIds = lateNow.tasks.map(({ id }) => id);
  const blockedIds = blocked.tasks.map(({ id }) => id);
  expect(doneIds).toContain(ownCompleted.id);
  expect(doneIds).not.toContain(otherPrivate.id);
  expect(doneIds).not.toContain(futureCompletion.id);
  expect(onTimeIds).not.toContain(weekend.id);
  expect(
    onTime.tasks.find(({ id }) => id === visibleLastWeek.id),
  ).toMatchObject({
    onTime: "ON_TIME",
    deadlineAt: previousWeekDone.toISOString(),
  });
  expect(
    onTime.tasks.find(({ id }) => id === unknownDeadline.id),
  ).toMatchObject({
    onTime: "UNKNOWN",
    deadlineAt: null,
  });
  expect(onTime.tasks.find(({ id }) => id === lateLastWeek.id)).toMatchObject({
    onTime: "LATE",
    deadlineAt: "2026-10-22T06:59:00.000Z",
  });
  expect(lateNow.tasks.find(({ id }) => id === late.id)?.owner.active).toBe(
    false,
  );
  expect(blockedIds).toContain(late.id);
  for (const hidden of [
    exactlyDue.id,
    declined.id,
    unaccepted.id,
    privateLate.id,
  ]) {
    expect(lateIds).not.toContain(hidden);
    expect(blockedIds).not.toContain(hidden);
  }
});

test("supplemental rows keep the shared task reasons, ranked separately from escalated decisions", async () => {
  const project = await fixtureProject();
  const dueDate = calendarDateToStorage("2026-10-28");
  const carry = await fixtureTask({
    rolloverCount: 3,
    dueDate,
    dueTime: "10:01",
    projectId: project.id,
  });
  const blocked = await fixtureTask({
    dueDate,
    isBlocked: true,
    blockedSince: new Date("2026-10-25T07:00:00.000Z"),
  });
  const escalated = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-15"),
    rolloverCount: 4,
  });
  const privateCarry = await fixtureTask({
    ownerId: actors.manager.id,
    isPrivate: true,
    rolloverCount: 4,
    dueDate,
    dueTime: "10:00",
  });
  const upcoming = await fixtureProject();
  await database.project.update({
    where: { id: upcoming.id },
    data: { type: "EVENT", eventDate: calendarDateToStorage("2026-11-10") },
  });

  const result = await overview();
  const rankedTasks = result.supplementalAttention.flatMap((row) =>
    "task" in row ? [row.task.id] : [],
  );
  expect(result.supplementalAttention).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "ROLLOVER",
        task: expect.objectContaining({
          id: carry.id,
          project: { id: project.id, name: project.name },
        }),
      }),
      expect.objectContaining({
        kind: "BLOCKED",
        task: expect.objectContaining({ id: blocked.id }),
      }),
    ]),
  );
  expect(rankedTasks.indexOf(carry.id)).toBeLessThan(
    rankedTasks.indexOf(blocked.id),
  );
  expect(rankedTasks).not.toContain(escalated.id);
  expect(rankedTasks).not.toContain(privateCarry.id);
  expect(result.upcomingEvents.map(({ id }) => id)).toContain(upcoming.id);
  expect(result.supplementalAttention.length).toBeLessThanOrEqual(5);
});

test("the snapshot and drill-down recheck signed-in identity and current management permissions", async () => {
  const check = async (
    actor: Pick<TaskActors["manager"], "id"> | null,
    code: string,
  ) => {
    await expect(
      readOverviewDashboard(database, actor, clock),
    ).rejects.toMatchObject({ code });
    await expect(
      readOverviewTile(database, actor, "late", clock),
    ).rejects.toMatchObject({ code });
  };
  await check(null, "UNAUTHENTICATED");
  await check(actors.owner, "FORBIDDEN");
  await database.user.update({
    where: { id: actors.manager.id },
    data: { active: false },
  });
  await check(actors.manager, "FORBIDDEN");
});
