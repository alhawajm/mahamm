import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import {
  teamDirectoryDtoSchema,
  teamPersonDtoSchema,
} from "../../src/lib/team";
import { calendarDateToStorage } from "../../src/lib/time";
import { getTeamPerson, listTeam } from "../../src/server/services/team";
import { updateTask } from "../../src/server/services/tasks";
import {
  before,
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("team");
const { database, fixtureTask, fixtureProject } = fixtures;
const today = "2026-10-28";
const plannedDate = calendarDateToStorage(today);
const overdue = calendarDateToStorage("2026-10-26");
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await fixtures.cleanup();
  await database.department.deleteMany({
    where: { slug: { startsWith: fixtures.prefix } },
  });
});
afterAll(fixtures.dispose);

test("person partitions shared declared plans, current work and remaining dates exactly once", async () => {
  const project = await fixtureProject();
  const department = await database.department.create({
    data: { slug: fixtures.prefix, nameEn: "Technology", nameAr: "التقنية" },
  });
  await database.user.update({
    where: { id: actors.owner.id },
    data: { departmentId: department.id },
  });
  const current = await fixtureTask({
    title: "Current planned work",
    status: "IN_PROGRESS",
    plannedDate,
    startedAt: before,
    isBlocked: true,
    blockedReason: "Hidden block reason",
    projectId: project.id,
  });
  const recent = new Date("2026-10-28T06:45:00.000Z");
  await database.activity.createMany({
    data: [
      {
        taskId: current.id,
        actorId: actors.owner.id,
        type: "STATUS_CHANGED",
        createdAt: before,
        data: { to: "IN_PROGRESS" },
      },
      {
        taskId: current.id,
        actorId: actors.owner.id,
        type: "STATUS_CHANGED",
        createdAt: recent,
        data: { to: "IN_PROGRESS", action: "RETURN" },
      },
      {
        taskId: current.id,
        actorId: actors.owner.id,
        type: "COMMENTED",
        createdAt: instant,
        data: { content: "Hidden event data" },
      },
      {
        taskId: current.id,
        actorId: actors.owner.id,
        type: "STATUS_CHANGED",
        createdAt: new Date("2026-10-28T08:00:00.000Z"),
        data: { to: "IN_PROGRESS" },
      },
    ],
  });
  const legacy = await fixtureTask({
    status: "IN_PROGRESS",
    startedAt: before,
    dueDate: calendarDateToStorage("2026-11-15"),
  });
  const plannedLate = await fixtureTask({ plannedDate, dueDate: overdue });
  const closed = await fixtureTask({
    plannedDate,
    status: "DONE",
    completedAt: new Date("2026-10-27T21:00:00.000Z"),
  });
  const dropped = await fixtureTask({
    plannedDate,
    status: "DROPPED",
    droppedAt: instant,
  });
  const previous = await fixtureTask({
    plannedDate,
    status: "DONE",
    completedAt: new Date("2026-10-27T20:59:59.999Z"),
  });
  const sameDayOverdue = await fixtureTask({
    dueDate: plannedDate,
    dueTime: "09:59",
  });
  const boundary = await fixtureTask({
    dueDate: plannedDate,
    dueTime: "10:00",
  });
  const laterThisWeek = await fixtureTask({});
  await fixtureTask({ dueDate: overdue, isBlocked: true });
  await fixtureTask({ status: "DONE", completedAt: instant });
  await fixtureTask({ dueDate: calendarDateToStorage("2026-11-01") });
  const result = teamPersonDtoSchema.parse(
    await getTeamPerson(database, actors.manager, actors.owner.id, clock),
  );
  expect(result.person.department).toEqual({
    nameEn: "Technology",
    nameAr: "التقنية",
  });
  const directory = await listTeam(database, actors.manager, clock);
  expect(
    directory.people.find(({ id }) => id === actors.owner.id)?.counts,
  ).toEqual({
    planned: 5,
    done: 1,
    blocked: 2,
    overdue: 3,
  });
  expect(result).not.toHaveProperty("counts");
  expect(result.inProgress).toEqual([
    expect.objectContaining({
      id: current.id,
      plannedToday: true,
      since: recent.toISOString(),
      isBlocked: true,
      project: { id: project.id, name: project.name },
    }),
    expect.objectContaining({
      id: legacy.id,
      plannedToday: false,
      since: before.toISOString(),
    }),
  ]);
  expect(result.todayTasks.map(({ id }) => id).sort()).toEqual(
    [plannedLate.id, closed.id, dropped.id, previous.id].sort(),
  );
  expect(result.weekTasks.map(({ id }) => id)).toEqual([
    sameDayOverdue.id,
    boundary.id,
    laterThisWeek.id,
  ]);
  const ids = [
    ...result.inProgress,
    ...result.todayTasks,
    ...result.weekTasks,
  ].map(({ id }) => id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(JSON.stringify(result)).not.toMatch(
    /Hidden block reason|Hidden event data|Original context|microsoftOid|searchText/,
  );
});

test("private and unaccepted rows cannot affect identifiers, counts, timestamps, group order or output for any viewer", async () => {
  await database.user.update({
    where: { id: actors.owner.id },
    data: { nameEn: "Zayd" },
  });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { nameEn: "Amani" },
  });
  await fixtureTask({ status: "IN_PROGRESS", startedAt: before });
  const viewers = [
    actors.owner,
    actors.outsider,
    actors.manager,
    actors.executive,
    actors.admin,
  ];
  const snapshot = async (viewer: TaskActors[keyof TaskActors]) => ({
    directory: teamDirectoryDtoSchema.parse(
      await listTeam(database, viewer, clock),
    ),
    detail: teamPersonDtoSchema.parse(
      await getTeamPerson(database, viewer, actors.owner.id, clock),
    ),
  });
  const baseline = new Map<string, Awaited<ReturnType<typeof snapshot>>>();
  for (const actor of viewers) {
    const value = await snapshot(actor);
    expect(value.detail.canReadStats).toBe(actor.id !== actors.outsider.id);
    baseline.set(actor.id, value);
  }
  const privateTask = await fixtureTask({
    title: "Private work never appears",
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    status: "IN_PROGRESS",
    plannedDate,
    isBlocked: true,
    dueDate: overdue,
  });
  await database.activity.create({
    data: {
      taskId: privateTask.id,
      type: "STATUS_CHANGED",
      createdAt: instant,
      data: { to: "IN_PROGRESS" },
    },
  });
  await fixtureTask({
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    status: "DONE",
    plannedDate,
    completedAt: instant,
  });
  for (const acceptance of ["PENDING", "DECLINED"] as const)
    await fixtureTask({
      acceptance,
      status: "IN_PROGRESS",
      plannedDate,
      dueDate: overdue,
      isBlocked: true,
    });
  for (const actor of viewers)
    expect(await snapshot(actor)).toEqual(baseline.get(actor.id));
  // A shared block moves the person only for viewers who can read that count.
  await fixtureTask({ isBlocked: true, dueDate: overdue });
  for (const actor of viewers) {
    const { directory, detail } = await snapshot(actor);
    const target = directory.people.findIndex(
      ({ id }) => id === actors.owner.id,
    );
    const colleague = directory.people.findIndex(
      ({ id }) => id === actors.outsider.id,
    );
    if (actor.role === "MEMBER") expect(colleague).toBeLessThan(target);
    else expect(target).toBeLessThan(colleague);
    const counts =
      actor.id === actors.outsider.id
        ? null
        : { planned: 0, done: 0, blocked: 1, overdue: 1 };
    expect(directory.people[target].counts).toEqual(counts);
    expect(detail).toEqual(baseline.get(actor.id)?.detail);
  }
});

test("handover clears a new owner's inherited plan and Team checks legacy declaration authors", async () => {
  const sender = actors.manager;
  const recipient = actors.outsider;
  const handedOver = await fixtureTask({ ownerId: sender.id, plannedDate });
  const plain = await fixtureTask({ ownerId: sender.id });
  for (const task of [handedOver, plain]) {
    const updated = await updateTask(
      database,
      sender,
      task.id,
      { ownerId: recipient.id },
      clock,
    );
    expect(updated).toMatchObject({ ownerId: recipient.id, plannedDate: null });
    expect(await fixtures.activity(task.id)).toEqual([
      expect.objectContaining({
        type: "OWNER_CHANGED",
        data: {
          from: sender.id,
          to: recipient.id,
          ...(task.id === handedOver.id ? { clearedPlannedDate: today } : {}),
        },
      }),
    ]);
  }

  const inherited = await fixtureTask({
    ownerId: recipient.id,
    plannedDate,
    status: "IN_PROGRESS",
    startedAt: before,
  });
  const legacyNoEvent = await fixtureTask({
    ownerId: recipient.id,
    plannedDate,
  });
  const redeclared = await fixtureTask({ ownerId: recipient.id, plannedDate });
  const earlier = new Date("2026-10-28T05:00:00.000Z");
  await database.activity.createMany({
    data: [
      {
        taskId: inherited.id,
        type: "PLANNED",
        actorId: recipient.id,
        createdAt: earlier,
        data: { date: today },
      },
      {
        taskId: inherited.id,
        type: "PLANNED",
        actorId: sender.id,
        createdAt: before,
        data: { date: today },
      },
      {
        taskId: redeclared.id,
        type: "PLANNED",
        actorId: sender.id,
        createdAt: earlier,
        data: { date: today },
      },
      {
        taskId: redeclared.id,
        type: "PLANNED",
        actorId: recipient.id,
        createdAt: before,
        data: { date: today },
      },
    ],
  });

  const person = await getTeamPerson(database, sender, recipient.id, clock);
  expect(person.inProgress).toEqual([
    expect.objectContaining({ id: inherited.id, plannedToday: false }),
  ]);
  expect(person.todayTasks.map(({ id }) => id).sort()).toEqual(
    [legacyNoEvent.id, redeclared.id].sort(),
  );
  expect(person.weekTasks.map(({ id }) => id)).toContain(handedOver.id);
  const directory = await listTeam(database, sender, clock);
  const card = directory.people.find(({ id }) => id === recipient.id);
  expect(card?.counts?.planned).toBe(2);
  expect(card?.inProgress).toEqual(person.inProgress);
});

test("resolves active authenticated viewers and active subjects before returning scoped task data", async () => {
  await expect(listTeam(database, null, clock)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await expect(
    getTeamPerson(database, actors.manager, "missing", clock),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(
    getTeamPerson(database, actors.manager, ` ${actors.owner.id}`, clock),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await database.user.update({
    where: { id: actors.manager.id },
    data: { role: "MEMBER" },
  });
  const directory = await listTeam(database, actors.manager, clock);
  expect(
    directory.people.find(({ id }) => id === actors.owner.id)?.counts,
  ).toBeNull();
  expect(
    (await getTeamPerson(database, actors.manager, actors.owner.id, clock))
      .canReadStats,
  ).toBe(false);
  await database.user.update({
    where: { id: actors.owner.id },
    data: { active: false },
  });
  expect(
    (await listTeam(database, actors.manager, clock)).people.some(
      ({ id }) => id === actors.owner.id,
    ),
  ).toBe(false);
  await expect(
    getTeamPerson(database, actors.manager, actors.owner.id, clock),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(listTeam(database, actors.owner, clock)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
});
