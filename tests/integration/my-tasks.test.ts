import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { myTasksSchema } from "../../src/lib/my-tasks";
import { calendarDateToStorage } from "../../src/lib/time";
import { getMyTasks } from "../../src/server/services/my-tasks";
import {
  before,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("my-tasks");
const { database, fixtureProject, fixtureTask } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("includes owned accepted work across all stages and dates", async () => {
  const project = await fixtureProject();
  const oldDue = calendarDateToStorage("2026-09-30");
  const openedEarlier = new Date("2026-09-01T07:00:00.000Z");
  const done = await fixtureTask({
    status: "DONE",
    dueDate: oldDue,
    completedAt: oldDue,
    createdAt: openedEarlier,
  });
  const dropped = await fixtureTask({
    status: "DROPPED",
    dueDate: calendarDateToStorage("2026-10-01"),
    droppedAt: oldDue,
    dropReason: "Team decided to close this work",
    createdAt: openedEarlier,
  });
  const working = await fixtureTask({
    status: "IN_PROGRESS",
    dueTime: "08:15",
    isBlocked: true,
    blockedReason: "Waiting for a document",
    blockedSince: before,
  });
  const review = await fixtureTask({
    status: "IN_REVIEW",
    reviewerId: actors.reviewer.id,
    dueTime: "10:00",
  });
  const january = await fixtureTask({
    title: "January task",
    dueDate: calendarDateToStorage("2027-01-20"),
    dueTime: "16:30",
    projectId: project.id,
  });

  const result = myTasksSchema.parse(await getMyTasks(database, actors.owner));
  expect(result.actorId).toBe(actors.owner.id);
  expect(result.tasks.map(({ id, status }) => [id, status])).toEqual([
    [done.id, "DONE"],
    [dropped.id, "DROPPED"],
    [working.id, "IN_PROGRESS"],
    [review.id, "IN_REVIEW"],
    [january.id, "TODO"],
  ]);
  expect(result.tasks[2]).toMatchObject({
    isBlocked: true,
    blockedReason: "Waiting for a document",
  });
  expect(result.tasks[4]).toMatchObject({
    id: january.id,
    dueDate: "2027-01-20",
    dueTime: "16:30",
    project: { name: project.name },
    latestNote: null,
  });
});

test("includes own private tasks and excludes pending, declined and other owners' work even for an administrator", async () => {
  const own = await fixtureTask({
    ownerId: actors.admin.id,
    creatorId: actors.admin.id,
    requesterId: actors.admin.id,
    isPrivate: true,
  });
  const otherPrivate = await fixtureTask({
    title: "Private colleague task",
    ownerId: actors.owner.id,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    isPrivate: true,
  });
  await fixtureTask({
    ownerId: actors.outsider.id,
    requesterId: actors.admin.id,
    reviewerId: actors.admin.id,
    status: "IN_REVIEW",
  });
  await fixtureTask({ ownerId: actors.admin.id, acceptance: "PENDING" });
  await fixtureTask({ ownerId: actors.admin.id, acceptance: "DECLINED" });
  await database.comment.create({
    data: {
      taskId: otherPrivate.id,
      authorId: actors.owner.id,
      body: "Private colleague note",
      createdAt: instant,
    },
  });

  const result = await getMyTasks(database, actors.admin);
  expect(result.tasks.map(({ id, isPrivate }) => [id, isPrivate])).toEqual([
    [own.id, true],
  ]);
  expect(JSON.stringify(result)).not.toContain("Private colleague");
  expect((await getMyTasks(database, actors.owner)).tasks[0]).toMatchObject({
    id: otherPrivate.id,
    latestNote: { body: "Private colleague note" },
  });
});

test("returns only the latest task note with a bounded excerpt and stable tie-break", async () => {
  const task = await fixtureTask();
  const emoji = "📝";
  const olderBody = "Earlier note";
  const tiedBody = "Same time but earlier in ID order";
  const clarificationBody = "Earlier assignment clarification";
  const body = `   Latest\n\tupdate  ${emoji.repeat(250)}   `;
  const clarificationAt = new Date("2026-10-28T07:01:00.000Z");
  await database.comment.createMany({
    data: [
      {
        id: `${task.id}-comment-z1`,
        taskId: task.id,
        authorId: actors.requester.id,
        body: olderBody,
        createdAt: before,
      },
      {
        id: `${task.id}-comment-a1`,
        taskId: task.id,
        authorId: actors.requester.id,
        body: tiedBody,
        createdAt: instant,
      },
      {
        id: `${task.id}-comment-z2`,
        taskId: task.id,
        authorId: actors.creator.id,
        body,
        createdAt: instant,
      },
    ],
  });
  for (const action of ["ASK", "REPLY"]) {
    const comment = await database.comment.create({
      data: {
        taskId: task.id,
        authorId: actors.requester.id,
        body: clarificationBody,
        createdAt: clarificationAt,
      },
    });
    await database.activity.create({
      data: {
        taskId: task.id,
        actorId: actors.requester.id,
        type: "COMMENTED",
        data: { action, commentId: comment.id, requestCycle: 1 },
        createdAt: clarificationAt,
      },
    });
  }

  const { tasks } = await getMyTasks(database, actors.owner);
  const note = tasks[0]?.latestNote;
  expect(note).toEqual({
    body: `Latest update ${emoji.repeat(225)}…`,
    createdAt: instant.toISOString(),
    author: { nameEn: actors.creator.nameEn, nameAr: null, active: true },
  });
  expect([...(note?.body ?? "")]).toHaveLength(240);
  expect(JSON.stringify(tasks)).not.toContain(olderBody);
  expect(JSON.stringify(tasks)).not.toContain(tiedBody);
  expect(JSON.stringify(tasks)).not.toContain(clarificationBody);
});

test("requires an active signed-in account", async () => {
  await expect(getMyTasks(database, null)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await expect(
    getMyTasks(database, { id: `${actors.owner.id}-missing` }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await database.user.update({
    where: { id: actors.owner.id },
    data: { active: false },
  });
  await expect(getMyTasks(database, actors.owner)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
});
