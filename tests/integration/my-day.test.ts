import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { groupMyDay, myDayDtoSchema } from "../../src/lib/my-day";
import { calendarDateToStorage } from "../../src/lib/time";
import { getMyDay } from "../../src/server/services/my-day";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("my-day");
const { database, fixtureTask, fixtureProject } = fixtures;
const today = "2026-10-28";
const date = calendarDateToStorage(today);
const january = "2027-01-14";
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("returns configured decision rules and keeps the previous My Day response shape available", async () => {
  const overdue = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-27"),
  });
  await fixtures.withSetting("rollover.decisionThreshold", 6, () =>
    fixtures.withSetting("overdue.escalateAfterWD", -1, async () => {
      const day = await getMyDay(database, actors.owner, clock);
      expect(day.decisionRules).toEqual({
        rolloverCount: 6,
        overdueWorkingDays: 5,
      });

      const legacy = await getMyDay(database, actors.owner, clock, false);
      expect(
        day.tasks.find(({ id }) => id === overdue.id)?.splitRevision,
      ).toMatch(/^[a-f0-9]{64}$/u);
      expect(
        legacy.tasks.find(({ id }) => id === overdue.id),
      ).not.toHaveProperty("splitRevision");
      const legacySchema = myDayDtoSchema.omit({ decisionRules: true });
      expect(legacySchema.safeParse(legacy).success).toBe(true);
      expect(legacySchema.safeParse(day).success).toBe(false);
    }),
  );
});

test("returns accepted work across deadlines once with checklist progress and server capabilities", async () => {
  const project = await fixtureProject();
  const own = await fixtureTask({
    projectId: project.id,
    dueDate: date,
    dueTime: "10:00",
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    checklist: {
      create: [
        { text: "Private checklist text", done: true, sortKey: "a0" },
        { text: "Private checklist text", done: false, sortKey: "a1" },
      ],
    },
  });
  const review = await fixtureTask({
    ownerId: actors.outsider.id,
    reviewerId: actors.owner.id,
    dueDate: calendarDateToStorage("2026-11-09"),
    status: "IN_REVIEW",
  });
  const waiting = await fixtureTask({
    ownerId: actors.outsider.id,
    requesterId: actors.owner.id,
  });
  const creatorOnly = await fixtureTask({
    ownerId: actors.outsider.id,
    creatorId: actors.owner.id,
  });
  const futurePlan = await fixtureTask({
    dueDate: calendarDateToStorage("2026-11-11"),
    plannedDate: date,
  });
  const future = await fixtureTask({
    dueDate: calendarDateToStorage(january),
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
  });
  const futureWorking = await fixtureTask({
    dueDate: calendarDateToStorage(january),
    status: "IN_PROGRESS",
  });
  const late = await fixtureTask({
    dueDate: date,
    dueTime: "09:59",
    plannedDate: date,
  });
  const laterThisWeek = await fixtureTask({});
  const done = await fixtureTask({
    status: "DONE",
    completedAt: new Date("2026-10-27T21:00:00.000Z"),
  });
  const early = await fixtureTask({
    status: "DONE",
    completedAt: new Date("2026-10-27T20:59:59.999Z"),
  });
  const later = await fixtureTask({
    status: "DONE",
    completedAt: new Date("2026-10-28T21:00:00.000Z"),
  });
  const dropped = await fixtureTask({ status: "DROPPED" });
  const pending = await fixtureTask({ acceptance: "PENDING", dueDate: date });
  const declined = await fixtureTask({
    acceptance: "DECLINED",
    dueDate: calendarDateToStorage(january),
  });
  const sentPending = await fixtureTask({
    ownerId: actors.outsider.id,
    requesterId: actors.owner.id,
    acceptance: "PENDING",
  });

  const day = myDayDtoSchema.parse(
    await getMyDay(database, actors.owner, clock),
  );
  expect(day).toMatchObject({
    actor: { id: actors.owner.id },
    now: instant.toISOString(),
    today,
  });
  const groups = groupMyDay(day);
  expect(
    Object.fromEntries(
      Object.entries(groups).map(([section, tasks]) => [
        section,
        tasks.map(({ id }) => id),
      ]),
    ),
  ).toEqual({
    review: [review.id],
    overdue: [late.id],
    today: [futureWorking.id, own.id, futurePlan.id],
    upcoming: [laterThisWeek.id, future.id],
    waiting: [waiting.id],
    done: [done.id],
  });
  expect(day.tasks).toHaveLength(9);
  const taskIds = day.tasks.map(({ id }) => id);
  for (const omitted of [
    creatorOnly,
    early,
    later,
    dropped,
    pending,
    declined,
    sentPending,
  ])
    expect(taskIds).not.toContain(omitted.id);
  expect(day.tasks.find(({ id }) => id === own.id)).toMatchObject({
    project: { id: project.id, name: project.name },
    checklist: { total: 2, done: 1 },
    dueDate: today,
    dueTime: "10:00",
    canTransition: true,
    canSchedule: true,
    canReview: false,
    canHandOver: false,
  });
  expect(groups.today[0]).toMatchObject({
    dueDate: january,
    plannedDate: null,
  });
  expect(groups.upcoming.find(({ id }) => id === future.id)).toMatchObject({
    dueDate: january,
    plannedDate: null,
    isPrivate: true,
  });
  expect(groups.review[0]).toMatchObject({
    canTransition: false,
    canSchedule: false,
    canReview: true,
    canHandOver: false,
  });
  expect(groups.waiting[0]).toMatchObject({
    canTransition: true,
    canSchedule: true,
    canReview: false,
    canHandOver: false,
  });
  expect(JSON.stringify(day)).not.toContain("Private checklist text");
  expect(day.inbox.map(({ id }) => id)).toEqual([pending.id]);
});

test("keeps colleagues' private rows out of upcoming work, reviews and requests for every role", async () => {
  const sharedTitle = "Shared review fixture";
  const visible = await fixtureTask({
    title: sharedTitle,
    ownerId: actors.outsider.id,
    reviewerId: actors.manager.id,
    requesterId: actors.manager.id,
    status: "IN_REVIEW",
  });
  const colleagueTask = await fixtureTask({
    title: "Colleague's January task",
    ownerId: actors.outsider.id,
    requesterId: actors.outsider.id,
    dueDate: calendarDateToStorage(january),
  });
  for (const actor of [
    actors.owner,
    actors.manager,
    actors.executive,
    actors.admin,
  ]) {
    // Historical private work can still name the viewer as requester and reviewer.
    const hiddenTitle = `Private review of ${actor.id}`;
    const hidden = await fixtureTask({
      title: hiddenTitle,
      description: "Private description must never leak",
      ownerId: actors.outsider.id,
      requesterId: actor.id,
      reviewerId: actor.id,
      isPrivate: true,
      status: "IN_REVIEW",
      dueDate: calendarDateToStorage(january),
    });
    const day = await getMyDay(database, actor, clock);
    const taskIds = day.tasks.map(({ id }) => id);
    expect(taskIds).not.toContain(hidden.id);
    expect(taskIds).not.toContain(colleagueTask.id);
    const encoded = JSON.stringify(day);
    expect(encoded).not.toContain(hiddenTitle);
    expect(encoded).not.toContain("Private description must never leak");
    expect(day.people).toContainEqual({
      id: actor.id,
      nameEn: actor.nameEn,
      nameAr: null,
    });
    if (actor.id === actors.manager.id) {
      expect(groupMyDay(day).review[0]).toMatchObject({
        id: visible.id,
        title: sharedTitle,
        canReview: true,
        canTransition: true,
        canSchedule: true,
        canHandOver: true,
      });
    }
  }
});

test("shows three inbox requests with executives first and newest first within priority", async () => {
  const earlier = new Date("2026-10-27T07:00:00.000Z");
  const chairmanOld = await fixtureTask({
    acceptance: "PENDING",
    requesterId: actors.executive.id,
    createdAt: earlier,
  });
  const chairmanNew = await fixtureTask({
    acceptance: "PENDING",
    requesterId: actors.executive.id,
    createdAt: instant,
  });
  const ordinaryNew = await fixtureTask({
    acceptance: "PENDING",
    requesterId: actors.admin.id,
    createdAt: instant,
  });
  await fixtureTask({ acceptance: "PENDING", createdAt: earlier });
  await fixtureTask({
    acceptance: "PENDING",
    ownerId: actors.outsider.id,
    requesterId: actors.executive.id,
    createdAt: instant,
  });
  await fixtureTask({
    acceptance: "PENDING",
    status: "DROPPED",
    requesterId: actors.executive.id,
    createdAt: instant,
  });

  const day = await getMyDay(database, actors.owner, clock);
  expect(day.tasks).toEqual([]);
  expect(day.inbox.map(({ id, fromChairman }) => [id, fromChairman])).toEqual([
    [chairmanNew.id, true],
    [chairmanOld.id, true],
    [ordinaryNew.id, false],
  ]);
  expect(day.inbox[0]?.requester).not.toHaveProperty("role");
  const newest = await fixtureTask({
    acceptance: "PENDING",
    requesterId: actors.executive.id,
    createdAt: new Date("2026-10-28T07:00:01.000Z"),
  });
  await fixtureTask({
    acceptance: "PENDING",
    requesterId: actors.executive.id,
    createdAt: new Date("2026-10-26T07:00:00.000Z"),
  });
  expect(
    (await getMyDay(database, actors.owner, clock)).inbox.map(({ id }) => id),
  ).toEqual([newest.id, chairmanNew.id, chairmanOld.id]);
});

test("reauthorizes a stale actor and derives permissions from the current account", async () => {
  await expect(getMyDay(database, null, clock)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  const task = await fixtureTask({
    ownerId: actors.outsider.id,
    reviewerId: actors.manager.id,
    status: "IN_REVIEW",
  });
  await database.user.update({
    where: { id: actors.manager.id },
    data: { role: "MEMBER" },
  });
  const day = await getMyDay(database, actors.manager, clock);
  expect(day.tasks.find(({ id }) => id === task.id)).toMatchObject({
    canTransition: false,
    canReview: true,
    canHandOver: false,
  });
  await database.user.update({
    where: { id: actors.manager.id },
    data: { active: false },
  });
  await expect(getMyDay(database, actors.manager, clock)).rejects.toMatchObject(
    { code: "FORBIDDEN" },
  );
});
