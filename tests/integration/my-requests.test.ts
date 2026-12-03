import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { myRequestHref, myRequestsSchema } from "../../src/lib/my-requests";
import { calendarDateToStorage } from "../../src/lib/time";
import { getMyRequests } from "../../src/server/services/my-requests";
import {
  before,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("my-requests");
const { database, fixtureTask } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

function request(input: Partial<Prisma.TaskUncheckedCreateInput> = {}) {
  return fixtureTask({
    requesterId: actors.owner.id,
    creatorId: actors.owner.id,
    ownerId: actors.reviewer.id,
    ...input,
  });
}

test("lists the signed-in member's requests in due order with current stages and outcomes", async () => {
  const date = calendarDateToStorage("2026-10-29");
  const finished = await request({
    creatorId: actors.reviewer.id,
    dueDate: calendarDateToStorage("2026-10-27"),
    status: "DONE",
    title: "A recorded verbal request",
  });
  const pending = await request({
    acceptance: "PENDING",
    dueDate: date,
    dueTime: "09:00",
  });
  const blocked = await request({
    dueDate: date,
    dueTime: "10:00",
    status: "IN_PROGRESS",
    isBlocked: true,
  });
  const declined = await request({ acceptance: "DECLINED", dueDate: date });
  const future = await request({
    dueDate: calendarDateToStorage("2027-01-20"),
    status: "IN_REVIEW",
  });
  const merged = await request({
    acceptance: "PENDING",
    status: "DROPPED",
    dueDate: null,
  });
  const cancelled = await request({
    acceptance: "DECLINED",
    status: "DROPPED",
    dueDate: null,
    createdAt: new Date("2026-10-28T06:05:00Z"),
  });
  await database.activity.create({
    data: { taskId: merged.id, type: "MERGED", createdAt: before },
  });
  const privateWork = await request({
    isPrivate: true,
    title: "Fixture private work of somebody else",
  });
  const colleagueRequest = await request({
    requesterId: actors.manager.id,
    title: "A request logged for a teammate",
  });
  const personal = await request({
    ownerId: actors.owner.id,
    isPrivate: true,
    title: "A private task I created for myself",
  });

  const summary = myRequestsSchema.parse(
    await getMyRequests(database, actors.owner),
  );
  expect(summary.actorId).toBe(actors.owner.id);
  expect(summary.items.map(({ id }) => id)).toEqual([
    finished.id,
    pending.id,
    blocked.id,
    declined.id,
    future.id,
    cancelled.id,
    merged.id,
  ]);
  expect(summary.items.map(({ state }) => state)).toEqual([
    { kind: "task", status: "DONE", isBlocked: false },
    { kind: "request", outcome: "PENDING" },
    { kind: "task", status: "IN_PROGRESS", isBlocked: true },
    { kind: "request", outcome: "DECLINED" },
    { kind: "task", status: "IN_REVIEW", isBlocked: false },
    { kind: "request", outcome: "CANCELLED" },
    { kind: "request", outcome: "MERGED" },
  ]);
  expect(myRequestHref(summary.items[0])).toBe(`/tasks/${finished.id}`);
  expect(myRequestHref(summary.items[1])).toBe(
    `/inbox?tab=sent&task=${pending.id}`,
  );
  const exported = JSON.stringify(summary);
  for (const task of [privateWork, colleagueRequest, personal]) {
    expect(exported).not.toContain(task.title);
    expect(exported).not.toContain(task.id);
  }
});

test("keeps the history of tasks taken back or handed back to their original requester", async () => {
  const self = { ownerId: actors.owner.id, status: "DROPPED" } as const;
  const takenBack = await request(self);
  const handedBack = await request(self);
  const alwaysPersonal = await request(self);
  const hidden = await request({
    ownerId: actors.reviewer.id,
    isPrivate: true,
  });
  await database.activity.createMany({
    data: [
      {
        taskId: takenBack.id,
        actorId: actors.owner.id,
        type: "ACCEPTED",
        data: { action: "TAKE" },
        createdAt: before,
      },
      {
        taskId: handedBack.id,
        actorId: actors.manager.id,
        type: "OWNER_CHANGED",
        data: { from: actors.reviewer.id, to: actors.owner.id },
        createdAt: before,
      },
      {
        taskId: hidden.id,
        actorId: actors.manager.id,
        type: "OWNER_CHANGED",
        data: { from: actors.owner.id, to: actors.reviewer.id },
        createdAt: before,
      },
    ],
  });
  const summary = await getMyRequests(database, actors.owner);
  expect(summary.items).toHaveLength(2);
  expect(new Set(summary.items.map(({ id }) => id))).toEqual(
    new Set([takenBack.id, handedBack.id]),
  );
  expect(
    summary.items.every(
      ({ state }) => state.kind === "task" && state.status === "DROPPED",
    ),
  ).toBe(true);
  expect(
    summary.items.find(({ id }) => id === alwaysPersonal.id),
  ).toBeUndefined();
});

test("serves an empty list to active members without sharing data with an inactive identity", async () => {
  await expect(getMyRequests(database, actors.owner)).resolves.toEqual({
    actorId: actors.owner.id,
    items: [],
  });
  await expect(getMyRequests(database, null)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await request();
  await database.user.update({
    where: { id: actors.owner.id },
    data: { active: false },
  });
  await expect(getMyRequests(database, actors.owner)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
});
