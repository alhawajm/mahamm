import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import type { Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  readOverviewMetrics,
  readPersonalMetrics,
} from "../../src/server/services/metrics";
import { changeTaskStatus } from "../../src/server/services/task-lifecycle";
import { updateTask } from "../../src/server/services/tasks";
import {
  before,
  clock,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("metrics");
const { database, fixtureProject, fixtureTask, withSetting } = fixtures;
const oct22Completion = new Date("2026-10-22T06:00:00Z");
const oct21Start = new Date("2026-10-21T06:00:00Z");
const oct20Creation = new Date("2026-10-20T06:00:00Z");
const lastWeek = "2026-10-18";
const seedUsers = SEED_IDS.users;
let actors: TaskActors;

beforeAll(async () => {
  await fixtures.connect();
  await seedDatabase(database);
}, 60_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

function overview(actor: Pick<TaskActors["manager"], "id"> = actors.manager) {
  return readOverviewMetrics(database, actor, clock);
}

async function completeLastWeek(
  owner: TaskActors["owner"],
  overrides: Partial<Prisma.TaskUncheckedCreateInput> = {},
) {
  const task = await fixtureTask({
    ownerId: owner.id,
    creatorId: owner.id,
    requesterId: owner.id,
    status: "IN_PROGRESS",
    createdAt: oct20Creation,
    updatedAt: oct21Start,
    lastActivityAt: oct21Start,
    startedAt: oct21Start,
    dueDate: calendarDateToStorage("2026-10-22"),
    dueTime: "10:00",
    ...overrides,
  });
  return changeTaskStatus(
    database,
    owner,
    task.id,
    { action: "COMPLETE" },
    fixedClock(oct22Completion),
  );
}

test("reads twelve completed Bahrain work weeks from the deterministic seed", async () => {
  const result = await overview({ id: seedUsers.mohamed });
  expect(result.today).toBe("2026-10-28");
  expect(result.tiles).toMatchObject({
    doneThisWeek: 0,
    priorFourWeekAverage: 2,
    onTime: { onTime: 6, completed: 8, rate: 0.75 },
    lateNow: 6,
    blockedNow: 1,
  });
  expect(result.completedByWeek).toEqual(
    [
      "2026-08-02",
      "2026-08-09",
      "2026-08-16",
      "2026-08-23",
      "2026-08-30",
      "2026-09-06",
      "2026-09-13",
      "2026-09-20",
      "2026-09-27",
      "2026-10-04",
      "2026-10-11",
      lastWeek,
    ].map((weekStart) => ({ weekStart, count: 2 })),
  );
  expect(result.workload.limit).toBe(6);
  const counts = Object.fromEntries(
    result.workload.people.map(({ id, count }) => [id, count]),
  );
  expect(counts).toMatchObject({
    [seedUsers.ali]: 2,
    [seedUsers.huda]: 3,
    [seedUsers.noor]: 2,
    [seedUsers.sara]: 2,
    [seedUsers.yousif]: 3,
    [seedUsers.layla]: 3,
  });
});

test("uses current account permissions for overview and personal metrics", async () => {
  const readPersonal = (actor: TaskActors["owner"] | null) =>
    readPersonalMetrics(database, actor, actors.owner.id, clock);
  await expect(
    readOverviewMetrics(database, null, clock),
  ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  await expect(readPersonal(null)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  const forgedAdmin = { ...actors.owner, role: "ADMIN" as const };
  await expect(overview(forgedAdmin)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(readPersonal(actors.outsider)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(
    readPersonalMetrics(database, actors.manager, " ", clock),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(
    readPersonalMetrics(
      database,
      actors.manager,
      `${fixtures.prefix}-absent`,
      clock,
    ),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(readPersonal(actors.owner)).resolves.toMatchObject({
    subjectId: actors.owner.id,
    today: "2026-10-28",
    onTime: { onTime: 0, completed: 0, rate: null },
    averageWorkingDays: null,
  });
  for (const manager of [actors.manager, actors.executive, actors.admin]) {
    await expect(overview(manager)).resolves.toMatchObject({
      today: "2026-10-28",
    });
    await expect(readPersonal(manager)).resolves.toMatchObject({
      subjectId: actors.owner.id,
    });
  }
  await database.user.update({
    where: { id: actors.admin.id },
    data: { active: false },
  });
  await expect(overview(actors.admin)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(readPersonal(actors.admin)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  const { workload } = await overview();
  expect(workload.people.map(({ id }) => id)).not.toContain(actors.admin.id);
});

test("excludes hidden and unaccepted work from completion, load, health and attention", async () => {
  const project = await fixtureProject();
  const baseline = await overview();
  const manager = actors.manager.id;
  const colleague = actors.owner.id;

  await completeLastWeek(actors.manager, {
    isPrivate: true,
    projectId: project.id,
  });
  const theirCompletion = await completeLastWeek(actors.owner, {
    isPrivate: true,
    projectId: project.id,
  });
  const overdueAndBlocked = {
    projectId: project.id,
    dueDate: calendarDateToStorage("2026-10-26"),
    isBlocked: true,
    blockedReason: "Waiting for a reply",
    blockedSince: new Date("2026-10-25T06:00:00Z"),
    rolloverCount: 3,
  } satisfies Partial<Prisma.TaskUncheckedCreateInput>;

  const myOpen = await fixtureTask({
    ...overdueAndBlocked,
    isPrivate: true,
    ownerId: manager,
    creatorId: manager,
  });
  const theirOpen = await fixtureTask({
    ...overdueAndBlocked,
    isPrivate: true,
    ownerId: colleague,
    creatorId: colleague,
  });
  const excluded = await Promise.all(
    (["PENDING", "DECLINED"] as const).map(async (acceptance) => {
      const open = await fixtureTask({ ...overdueAndBlocked, acceptance });
      const completed = await fixtureTask({
        acceptance,
        projectId: project.id,
        status: "DONE",
        completedAt: oct22Completion,
        createdAt: oct20Creation,
      });
      return { open, completed };
    }),
  );
  await database.activity.createMany({
    data: [
      myOpen.id,
      theirOpen.id,
      ...excluded.map(({ open }) => open.id),
    ].flatMap((taskId) =>
      ["2026-09-25", "2026-10-23", "2026-10-27"].map((date) => ({
        taskId,
        type: "ROLLED_OVER",
        createdAt: new Date(`${date}T03:00:00Z`),
      })),
    ),
  });

  const result = await overview();
  expect(result.tiles).toEqual({
    ...baseline.tiles,
    lateNow: baseline.tiles.lateNow + 1,
    blockedNow: baseline.tiles.blockedNow + 1,
    priorFourWeekAverage: baseline.tiles.priorFourWeekAverage + 0.25,
    onTime: { onTime: 7, completed: 9, rate: 7 / 9 },
  });
  expect(result.completedByWeek).toEqual(
    baseline.completedByWeek.map((week) =>
      week.weekStart === lastWeek ? { ...week, count: week.count + 1 } : week,
    ),
  );
  expect(result.workload.people.find(({ id }) => id === manager)?.count).toBe(
    1,
  );
  expect(result.workload.people.find(({ id }) => id === colleague)?.count).toBe(
    0,
  );
  expect(result.projects.find(({ id }) => id === project.id)).toMatchObject({
    metrics: { done: 1, total: 2, progress: 0.5, open: 1 },
  });
  expect(result.attention).toEqual(baseline.attention);
  const serialized = JSON.stringify(result);
  for (const hidden of [
    theirCompletion.id,
    theirOpen.id,
    ...excluded.flatMap(({ open, completed }) => [open.id, completed.id]),
  ]) {
    expect(serialized.includes(hidden)).toBe(false);
  }
  await expect(
    readPersonalMetrics(database, actors.manager, manager, clock),
  ).resolves.toMatchObject({
    doneThisMonth: 1,
    onTime: { onTime: 1, completed: 1, rate: 1 },
    averageWorkingDays: 1,
    rolloversThisMonth: 2,
    tasksRolledOverMoreThanOnce: 1,
  });
  await expect(
    readPersonalMetrics(database, actors.owner, colleague, clock),
  ).resolves.toMatchObject({
    doneThisMonth: 1,
    rolloversThisMonth: 2,
    tasksRolledOverMoreThanOnce: 1,
  });
  await expect(
    readPersonalMetrics(database, actors.manager, colleague, clock),
  ).resolves.toMatchObject({
    doneThisMonth: 0,
    onTime: { onTime: 0, completed: 0, rate: null },
    averageWorkingDays: null,
    rolloversThisMonth: 0,
    tasksRolledOverMoreThanOnce: 0,
  });
});

test("retains the recorded completion owner and deadline after shared task edits", async () => {
  const task = await completeLastWeek(actors.owner, {
    creatorId: actors.manager.id,
  });
  const overviewBefore = await overview();
  const historyBefore = await fixtures.activity(task.id);
  const completion = historyBefore.find(
    ({ type }) => type === "STATUS_CHANGED",
  );
  expect(completion?.data).toHaveProperty("completion", {
    ownerId: actors.owner.id,
    dueDate: "2026-10-22",
    dueTime: "10:00",
    deadlineAt: "2026-10-22T07:00:00.000Z",
  });
  await updateTask(
    database,
    actors.admin,
    task.id,
    {
      ownerId: actors.outsider.id,
      dueDate: "2026-10-21",
      dueTime: "08:00",
    },
    clock,
  );
  expect((await overview()).tiles.onTime).toEqual(overviewBefore.tiles.onTime);
  for (const viewer of [actors.owner, actors.manager]) {
    await expect(
      readPersonalMetrics(database, viewer, actors.owner.id, clock),
    ).resolves.toMatchObject({
      doneThisMonth: 1,
      onTime: { onTime: 1, completed: 1, rate: 1 },
      averageWorkingDays: 1,
    });
  }
  await expect(
    readPersonalMetrics(database, actors.outsider, actors.outsider.id, clock),
  ).resolves.toMatchObject({
    doneThisMonth: 0,
    onTime: { onTime: 0, completed: 0, rate: null },
  });
  const historyAfter = await fixtures.activity(task.id);
  expect(historyAfter).toEqual(expect.arrayContaining(historyBefore));
  expect(historyAfter.map(({ type }) => type)).toEqual(
    expect.arrayContaining(["STATUS_CHANGED", "DUE_CHANGED", "OWNER_CHANGED"]),
  );

  await updateTask(
    database,
    actors.admin,
    task.id,
    { ownerId: actors.manager.id },
    clock,
  );
  await updateTask(
    database,
    actors.manager,
    task.id,
    { isPrivate: true },
    clock,
  );
  for (const otherViewer of [actors.owner, actors.admin]) {
    await expect(
      readPersonalMetrics(database, otherViewer, actors.owner.id, clock),
    ).resolves.toMatchObject({
      doneThisMonth: 0,
      onTime: { onTime: 0, completed: 0, rate: null },
    });
  }
});

test("recovers a legacy completion from the original time in the edit audit", async () => {
  const task = await fixtureTask({
    ownerId: actors.owner.id,
    creatorId: actors.owner.id,
    status: "DONE",
    createdAt: oct20Creation,
    updatedAt: oct22Completion,
    lastActivityAt: oct22Completion,
    startedAt: oct21Start,
    completedAt: oct22Completion,
    dueDate: calendarDateToStorage("2026-10-22"),
    dueTime: "10:00",
  });
  await database.activity.create({
    data: {
      taskId: task.id,
      type: "STATUS_CHANGED",
      actorId: actors.owner.id,
      createdAt: oct22Completion,
      data: { from: "IN_PROGRESS", to: "DONE" },
    },
  });
  await updateTask(
    database,
    actors.admin,
    task.id,
    { ownerId: actors.outsider.id, dueTime: "08:00" },
    clock,
  );
  await expect(
    readPersonalMetrics(database, actors.owner, actors.owner.id, clock),
  ).resolves.toMatchObject({
    doneThisMonth: 1,
    onTime: { onTime: 1, completed: 1, rate: 1 },
  });
  await expect(
    readPersonalMetrics(database, actors.outsider, actors.outsider.id, clock),
  ).resolves.toMatchObject({ doneThisMonth: 0 });
});

test("counts each current or overdue task once and flags only loads above the setting", async () => {
  const monday = calendarDateToStorage("2026-10-26");
  await fixtureTask({ ownerId: actors.owner.id, dueDate: monday });
  await fixtureTask({ ownerId: actors.outsider.id, dueDate: monday });
  await fixtureTask({
    ownerId: actors.outsider.id,
    dueDate: calendarDateToStorage("2026-10-29"),
  });

  await withSetting("workload.softLimit", 1, async () => {
    const result = await overview();
    expect(result.workload.limit).toBe(1);
    expect(result.workload.people).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: actors.owner.id, count: 1 }),
        expect.objectContaining({ id: actors.outsider.id, count: 2 }),
      ]),
    );
    expect(
      result.attention.filter(
        (row) =>
          row.kind === "WORKLOAD" &&
          [actors.owner.id, actors.outsider.id].includes(row.ownerId),
      ),
    ).toEqual([{ kind: "WORKLOAD", ownerId: actors.outsider.id, count: 2 }]);
  });
});

async function event(date: string, status: "ACTIVE" | "ARCHIVED" = "ACTIVE") {
  return database.project.create({
    data: {
      id: `${fixtures.prefix}-event-${date}-${status}`,
      name: `Metrics event ${date}`,
      type: "EVENT",
      eventDate: calendarDateToStorage(date),
      ownerId: actors.owner.id,
      status,
      createdAt: before,
      updatedAt: before,
    },
  });
}

test("shares project health and filters upcoming events to active projects within sixty days", async () => {
  const today = await event("2026-10-28");
  const lastDay = await event("2026-12-27");
  const past = await event("2026-10-27");
  const later = await event("2026-12-28");
  const archived = await event("2026-11-01", "ARCHIVED");
  const result = await overview();
  const projectIds = result.projects.map(({ id }) => id);
  const eventIds = result.upcomingEvents.map(({ id }) => id);
  expect(projectIds).toEqual(
    expect.arrayContaining([today.id, lastDay.id, past.id, later.id]),
  );
  expect(projectIds).not.toContain(archived.id);
  expect(eventIds).toEqual(expect.arrayContaining([today.id, lastDay.id]));
  for (const project of [past, later, archived]) {
    expect(eventIds).not.toContain(project.id);
  }
  expect(result.upcomingEvents.find(({ id }) => id === today.id)).toMatchObject(
    {
      eventDate: "2026-10-28",
      metrics: {
        progress: 0,
        health: { status: "AT_RISK", reason: "EVENT_PROGRESS" },
      },
    },
  );
  expect(result.projects.find(({ id }) => id === past.id)).toMatchObject({
    metrics: { health: { status: "ON_TRACK" } },
  });
});
