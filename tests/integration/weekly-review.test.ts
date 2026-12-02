import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { calendarDateToStorage } from "../../src/lib/time";
import { readWeeklyReview } from "../../src/server/services/weekly-review";
import {
  before,
  clock,
  fingerprint,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("weekly-review");
const { database, prefix, fixtureTask, fixtureProject } = fixtures;
const weekStart = calendarDateToStorage("2026-10-25");
const lastSunday = new Date("2026-10-17T21:00:00.000Z");
const lastThursdayEnd = new Date("2026-10-22T20:59:59.999Z");
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.weeklyReview.deleteMany({
    where: { id: { startsWith: prefix } },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

async function event(
  date: string | null,
  overrides: Partial<Prisma.ProjectUncheckedUpdateInput> = {},
) {
  const project = await fixtureProject();
  return database.project.update({
    where: { id: project.id },
    data: {
      type: "EVENT",
      eventDate: date === null ? null : calendarDateToStorage(date),
      ...overrides,
    },
  });
}

function owned<T extends { id: string }>(rows: readonly T[]) {
  return rows.filter(({ id }) => id.startsWith(prefix));
}

async function records() {
  const [reviews, tasks, activity, notifications] = await Promise.all([
    database.weeklyReview.findMany({ orderBy: { id: "asc" } }),
    database.task.findMany({
      where: { id: { startsWith: prefix } },
      orderBy: { id: "asc" },
    }),
    database.activity.findMany({
      where: { taskId: { startsWith: prefix } },
      orderBy: { id: "asc" },
    }),
    database.notification.findMany({
      where: { userId: { startsWith: prefix } },
      orderBy: { id: "asc" },
    }),
  ]);
  return fingerprint({ reviews, tasks, activity, notifications });
}

test("reads the injected Bahrain period without starting or completing a review", async () => {
  await fixtureTask({ isBlocked: true, blockedSince: before });
  const saved = await records();
  const existing = await database.weeklyReview.findUnique({
    where: { weekStart },
  });
  const result = await readWeeklyReview(database, actors.admin, clock);
  expect(result.actorId).toBe(actors.admin.id);
  expect(result.period).toEqual({
    today: "2026-10-28",
    weekStart: "2026-10-25",
    weekEnd: "2026-10-29",
    previousWeekStart: "2026-10-18",
    upcomingEventThrough: "2026-11-27",
    highlighted: false,
  });
  expect(result.review?.id ?? null).toBe(existing?.id ?? null);
  await readWeeklyReview(database, actors.owner, clock);
  expect(await records()).toBe(saved);
});

test("includes only shared Done completions in the preceding Sunday–Thursday Bahrain interval", async () => {
  const sunday = await fixtureTask({
    status: "DONE",
    completedAt: lastSunday,
  });
  const thursday = await fixtureTask({
    status: "DONE",
    ownerId: actors.outsider.id,
    completedAt: lastThursdayEnd,
  });
  for (const completedAt of [
    new Date("2026-10-17T20:59:59.999Z"),
    new Date("2026-10-22T21:00:00.000Z"),
    new Date("2026-10-24T09:00:00.000Z"),
    new Date("2026-10-24T21:00:00.000Z"),
    null,
  ]) {
    await fixtureTask({ status: "DONE", completedAt });
  }
  await fixtureTask({ status: "IN_PROGRESS", completedAt: lastSunday });

  const result = await readWeeklyReview(database, actors.admin, clock);
  expect(owned(result.completed)).toEqual([
    expect.objectContaining({
      id: thursday.id,
      completedAt: lastThursdayEnd.toISOString(),
      owner: expect.objectContaining({ id: actors.outsider.id }),
    }),
    expect.objectContaining({
      id: sunday.id,
      completedAt: lastSunday.toISOString(),
      owner: expect.objectContaining({ id: actors.owner.id }),
    }),
  ]);
});

test("includes accepted blocked work in every open status, oldest block first", async () => {
  const early = await fixtureTask({
    status: "TODO",
    isBlocked: true,
    blockedReason: "Waiting for a fixture decision",
    blockedSince: lastSunday,
  });
  const later = await fixtureTask({
    status: "IN_PROGRESS",
    isBlocked: true,
    blockedSince: before,
  });
  const legacy = await fixtureTask({
    status: "IN_REVIEW",
    isBlocked: true,
    blockedSince: null,
  });
  await fixtureTask({ isBlocked: false, blockedSince: lastSunday });
  await fixtureTask({ status: "DONE", isBlocked: true });
  await fixtureTask({ status: "DROPPED", isBlocked: true });
  await database.taskHelper.create({
    data: { taskId: early.id, userId: actors.creator.id },
  });

  const result = await readWeeklyReview(database, actors.owner, clock);
  expect(owned(result.blocked).map(({ id }) => id)).toEqual([
    early.id,
    later.id,
    legacy.id,
  ]);
  expect(result.blocked.find(({ id }) => id === early.id)).toMatchObject({
    blockedReason: "Waiting for a fixture decision",
    blockedSince: lastSunday.toISOString(),
    canAddHelper: true,
    helperIds: [actors.creator.id],
    revision: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
  const colleague = await readWeeklyReview(database, actors.outsider, clock);
  expect(
    colleague.blocked.find(({ id }) => id === early.id)?.canAddHelper,
  ).toBe(false);
  const manager = await readWeeklyReview(database, actors.manager, clock, true);
  expect(manager.blocked.find(({ id }) => id === early.id)?.canAddHelper).toBe(
    true,
  );
});

test("lists rolled and overdue candidates by effective deadline with only authorized actions", async () => {
  const oldest = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-25"),
  });
  const today = calendarDateToStorage("2026-10-28");
  const timed = await fixtureTask({ dueDate: today, dueTime: "09:50" });
  const otherOwner = await fixtureTask({
    dueDate: today,
    dueTime: "09:59",
    ownerId: actors.outsider.id,
  });
  const rolled = await fixtureTask({ rolloverCount: 1, status: "IN_REVIEW" });
  await fixtureTask({ dueDate: today, dueTime: "10:00" });
  await fixtureTask({ dueDate: today });
  await fixtureTask({ dueDate: null, rolloverCount: 3 });
  await fixtureTask();

  const result = await readWeeklyReview(database, actors.owner, clock);
  expect(
    owned(result.decisions).map(({ id, actions }) => [id, actions]),
  ).toEqual([
    [oldest.id, ["NEW_DATE", "SPLIT", "DROP"]],
    [timed.id, ["NEW_DATE", "SPLIT", "DROP"]],
    [otherOwner.id, []],
    [rolled.id, ["NEW_DATE", "DROP"]],
  ]);
  const presented = await readWeeklyReview(
    database,
    actors.manager,
    clock,
    true,
  );
  expect(presented.presenting).toBe(true);
  expect(owned(presented.decisions).map(({ actions }) => actions)).toEqual([
    ["NEW_DATE", "HAND_OVER", "SPLIT", "DROP"],
    ["NEW_DATE", "HAND_OVER", "SPLIT", "DROP"],
    ["NEW_DATE", "HAND_OVER", "SPLIT", "DROP"],
    ["NEW_DATE", "HAND_OVER", "DROP"],
  ]);
  expect(owned(presented.decisions)[3]).toEqual({
    id: rolled.id,
    title: rolled.title,
    owner: {
      id: actors.owner.id,
      nameEn: actors.owner.nameEn,
      nameAr: actors.owner.nameAr,
      active: true,
    },
    project: null,
    dueDate: "2026-10-29",
    rolloverCount: 1,
    revision: expect.stringMatching(/^[a-f0-9]{64}$/u),
    actions: ["NEW_DATE", "HAND_OVER", "DROP"],
  });
});

test("lists only shared accepted open work due within the current Sunday–Thursday calendar dates", async () => {
  const sunday = await fixtureTask({
    title: "Sunday work",
    dueDate: calendarDateToStorage("2026-10-25"),
  });
  const middle = await fixtureTask({
    title: "Wednesday work",
    ownerId: actors.outsider.id,
    status: "IN_PROGRESS",
    dueDate: calendarDateToStorage("2026-10-28"),
  });
  const thursday = await fixtureTask({
    title: "Thursday work",
    status: "IN_REVIEW",
    isBlocked: true,
    dueDate: calendarDateToStorage("2026-10-29"),
  });
  const sameDate = await fixtureTask({
    title: "Other Thursday work",
    dueDate: calendarDateToStorage("2026-10-29"),
  });
  for (const dueDate of ["2026-10-24", "2026-10-30", "2026-11-01"])
    await fixtureTask({ dueDate: calendarDateToStorage(dueDate) });
  await fixtureTask({ dueDate: null });
  for (const status of ["DONE", "DROPPED"] as const)
    await fixtureTask({ status });

  const result = await readWeeklyReview(database, actors.owner, clock);
  const rows = owned(result.dueThisWeek);
  expect(rows.map(({ id }) => id)).toEqual([
    sunday.id,
    middle.id,
    ...[thursday.id, sameDate.id].sort(),
  ]);
  expect(rows.map(({ dueDate }) => dueDate)).toEqual([
    "2026-10-25",
    "2026-10-28",
    "2026-10-29",
    "2026-10-29",
  ]);
  expect(rows.find(({ id }) => id === middle.id)).toEqual({
    id: middle.id,
    title: "Wednesday work",
    dueDate: "2026-10-28",
    owner: {
      id: actors.outsider.id,
      nameEn: actors.outsider.nameEn,
      nameAr: actors.outsider.nameAr,
      active: true,
    },
  });
  expect(
    rows.every(
      (row) => Object.keys(row).sort().join(",") === "dueDate,id,owner,title",
    ),
  ).toBe(true);
});

test("private work, including the facilitator's own, and unaccepted work cannot affect any review section or event progress", async () => {
  const project = await event("2026-10-28");
  await fixtureTask({
    projectId: project.id,
    status: "DONE",
    completedAt: lastSunday,
  });
  await fixtureTask({
    projectId: project.id,
    status: "IN_PROGRESS",
    isBlocked: true,
    blockedSince: before,
  });
  const viewers = [
    actors.owner,
    actors.outsider,
    actors.manager,
    actors.executive,
    actors.admin,
  ];
  const readBothViews = () =>
    Promise.all(
      viewers.flatMap((viewer) => [
        readWeeklyReview(database, viewer, clock, false),
        readWeeklyReview(database, viewer, clock, true),
      ]),
    );
  const baseline = await readBothViews();
  for (const viewer of viewers) {
    for (const status of ["DONE", "IN_PROGRESS"] as const) {
      await fixtureTask({
        title: "Private review sentinel",
        projectId: project.id,
        ownerId: viewer.id,
        creatorId: viewer.id,
        requesterId: viewer.id,
        status,
        isPrivate: true,
        isBlocked: true,
        blockedReason: "Private reason sentinel",
        blockedSince: lastSunday,
        completedAt: lastSunday,
        rolloverCount: 3,
      });
    }
  }
  for (const acceptance of ["PENDING", "DECLINED"] as const) {
    for (const status of ["DONE", "IN_PROGRESS"] as const) {
      await fixtureTask({
        title: "Unaccepted review sentinel",
        projectId: project.id,
        acceptance,
        status,
        isBlocked: true,
        blockedSince: lastSunday,
        completedAt: lastSunday,
        rolloverCount: 3,
      });
    }
  }
  const after = await readBothViews();
  expect(after.map(fingerprint)).toEqual(baseline.map(fingerprint));
  for (const result of after) {
    expect(result.events.find(({ id }) => id === project.id)?.progress).toEqual(
      {
        done: 1,
        inProgress: 1,
        inReview: 0,
        total: 2,
      },
    );
  }
});

test("keeps named load in the workspace and projects only the team total for every role", async () => {
  await fixtureTask();
  await fixtureTask();
  await fixtureTask({ ownerId: actors.outsider.id });
  const inactive = actors.creator;
  await fixtureTask({ ownerId: inactive.id });
  await database.user.update({
    where: { id: inactive.id },
    data: { active: false },
  });

  const self = await readWeeklyReview(database, actors.owner, clock);
  expect(self.load.total).toBe(self.dueThisWeek.length);
  expect(
    self.load.people.map(({ person, count }) => [person.id, count]),
  ).toEqual([[actors.owner.id, 2]]);
  expect(self.canFinish).toBe(false);
  expect(self.people.some(({ id }) => id === inactive.id)).toBe(false);

  for (const viewer of [actors.manager, actors.executive, actors.admin]) {
    const workspace = await readWeeklyReview(database, viewer, clock);
    expect(workspace.canFinish).toBe(!workspace.review?.completedAt);
    const counts = new Map(
      workspace.load.people.map(({ person, count }) => [person.id, count]),
    );
    expect(counts.get(actors.owner.id)).toBe(2);
    expect(counts.get(actors.outsider.id)).toBe(1);
    expect(counts.get(inactive.id)).toBe(1);
    expect(counts.get(actors.requester.id)).toBe(0);
    const presentation = await readWeeklyReview(database, viewer, clock, true);
    expect(presentation.load).toEqual({
      total: workspace.load.total,
      people: [],
    });
  }
  const shared = await readWeeklyReview(database, actors.owner, clock, true);
  expect(shared.load).toEqual({ total: self.load.total, people: [] });
});

test("includes active events today through day 30 and computes accepted non-dropped shared progress", async () => {
  const today = await event("2026-10-28");
  const day30 = await event("2026-11-27");
  await event("2026-10-27");
  await event("2026-11-28");
  await event("2026-11-01", { status: "ARCHIVED" });
  await event("2026-11-01", { type: "STANDARD" });
  await event(null);
  for (const status of ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE"] as const)
    await fixtureTask({ projectId: today.id, status });
  await fixtureTask({ projectId: today.id, status: "DROPPED" });

  const result = await readWeeklyReview(database, actors.admin, clock);
  expect(owned(result.events)).toEqual([
    {
      id: today.id,
      name: today.name,
      date: "2026-10-28",
      progress: { done: 1, inProgress: 1, inReview: 1, total: 4 },
    },
    {
      id: day30.id,
      name: day30.name,
      date: "2026-11-27",
      progress: { done: 0, inProgress: 0, inReview: 0, total: 0 },
    },
  ]);
});

test("reads an existing completed weekly record without rewriting its timestamps or facilitator", async () => {
  const existing = await database.weeklyReview.findUnique({
    where: { weekStart },
  });
  const review =
    existing ??
    (await database.weeklyReview.create({
      data: {
        id: `${prefix}-review`,
        weekStart,
        facilitatorId: actors.admin.id,
        startedAt: new Date("2026-10-25T06:00:00.000Z"),
        completedAt: new Date("2026-10-25T06:14:00.000Z"),
      },
    }));
  const saved = await records();
  for (const viewer of [actors.admin, actors.owner]) {
    const result = await readWeeklyReview(database, viewer, clock);
    expect(result.review).toEqual({
      id: review.id,
      startedAt: review.startedAt.toISOString(),
      completedAt: review.completedAt?.toISOString() ?? null,
    });
    expect(result.canFinish).toBe(
      viewer.role === "ADMIN" && !review.completedAt,
    );
  }
  expect(
    await database.weeklyReview.findUnique({ where: { id: review.id } }),
  ).toEqual(review);
  expect(await records()).toBe(saved);
});

test("denies missing and newly deactivated identities before exposing shared review data", async () => {
  await fixtureTask({ status: "DONE", completedAt: lastSunday });
  await expect(readWeeklyReview(database, null, clock)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await database.user.update({
    where: { id: actors.owner.id },
    data: { active: false },
  });
  const saved = await records();
  await expect(
    readWeeklyReview(database, actors.owner, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(await records()).toBe(saved);
});
