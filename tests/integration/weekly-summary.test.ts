import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
} from "../../src/lib/time";
import { weeklySummarySchema } from "../../src/lib/weekly-summary";
import {
  captureWeeklySummary,
  readWeeklySummary,
} from "../../src/server/services/weekly-summary";
import { taskFixtures, type TaskActors } from "../helpers/task-fixtures";

const fixtures = taskFixtures("weekly-summary");
const { database, fixtureTask } = fixtures;
const week = "2026-07-19";
const priorWeek = "2026-07-12";
const publishedAt = new Date("2026-07-19T08:30:00Z");
const createdAt = new Date("2026-07-01T07:00:00Z");
const fixtureWeeks = new Set<Date>();
let actors: TaskActors;

beforeAll(fixtures.connect);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.weeklySummary.deleteMany({
    where: { weekStart: { in: [...fixtureWeeks] } },
  });
  fixtureWeeks.clear();
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

function task(data: Partial<Prisma.TaskUncheckedCreateInput>) {
  return fixtureTask({
    createdAt,
    lastActivityAt: createdAt,
    updatedAt: createdAt,
    dueDate: calendarDateToStorage("2026-07-06"),
    ...data,
  });
}

async function publish(weekStart: string, completedReview: boolean) {
  const date = new Date(`${weekStart}T08:30:00Z`);
  const row = await database.$transaction(async (transaction) => {
    const snapshot = await captureWeeklySummary(
      transaction,
      weekStart,
      date,
      completedReview ? new Date(`${weekStart}T08:00:00Z`) : null,
    );
    return transaction.weeklySummary.create({
      data: {
        weekStart: calendarDateToStorage(weekStart),
        publishedAt: date,
        snapshot,
      },
    });
  });
  fixtureWeeks.add(row.weekStart);
  return row;
}

test("keeps current visibility through every report section and comparison", async () => {
  const project = await fixtures.fixtureProject();
  await database.project.update({
    where: { id: project.id },
    data: {
      type: "EVENT",
      eventDate: calendarDateToStorage("2026-07-28"),
      createdAt,
    },
  });
  const waiting = await task({
    title: "Venue supplier",
    projectId: project.id,
    isBlocked: true,
    blockedSince: createdAt,
  });
  const finished = await task({
    title: "Confirm the venue",
    projectId: project.id,
    status: "DONE",
    completedAt: new Date("2026-07-16T07:00:00Z"),
    dueDate: calendarDateToStorage("2026-07-17"),
  });
  await task({
    status: "DONE",
    completedAt: new Date("2026-07-09T07:00:00Z"),
    dueDate: calendarDateToStorage("2026-07-08"),
  });
  const privateTask = await task({
    title: "Fixture private work",
    creatorId: actors.manager.id,
    ownerId: actors.manager.id,
    requesterId: actors.manager.id,
    isPrivate: true,
    isBlocked: true,
  });
  const pending = await task({ acceptance: "PENDING", projectId: project.id });
  await publish(priorWeek, false);

  const afterReview = new Date("2026-07-19T08:15:00Z");
  const duringReview = new Date("2026-07-19T07:45:00Z");
  await database.activity.createMany({
    data: [
      { taskId: waiting.id, createdAt: duringReview, action: "ADD_HELPER" },
      { taskId: privateTask.id, createdAt: duringReview, action: "NEW_DATE" },
      { taskId: pending.id, createdAt: duringReview, action: "NEW_DATE" },
      { taskId: waiting.id, createdAt: afterReview, action: "DROP" },
    ].map(({ action, ...event }) => ({
      ...event,
      type: "DECIDED_IN_REVIEW",
      data: { weekStart: week, action },
    })),
  });
  const row = await publish(week, true);
  const stored = JSON.stringify(row.snapshot);
  expect(stored).not.toContain(privateTask.id);
  expect(stored).not.toContain(pending.id);
  expect(stored).not.toContain(waiting.title);
  expect(stored).not.toContain(finished.title);

  async function read() {
    const { report } = weeklySummarySchema.parse(
      await readWeeklySummary(database, actors.manager, week),
    );
    expect(report).not.toBeNull();
    return report;
  }

  expect(await read()).toMatchObject({
    from: "2026-07-12",
    through: "2026-07-16",
    publishedAt: publishedAt.toISOString(),
    metrics: {
      done: { value: 1, change: 0 },
      late: { value: 1, change: 0 },
      blocked: { value: 1, change: 0 },
      onTime: { value: 50, change: 50 },
    },
    attention: expect.arrayContaining([
      expect.objectContaining({ taskId: waiting.id, title: waiting.title }),
    ]),
    decisions: [
      expect.objectContaining({ taskId: waiting.id, action: "ADD_HELPER" }),
    ],
    events: [expect.objectContaining({ id: project.id, progress: 0.5 })],
    highlights: [{ id: project.id, name: project.name, done: 1 }],
  });
  const latest = await database.weeklySummary.findFirstOrThrow({
    orderBy: { weekStart: "desc" },
    select: { weekStart: true },
  });
  expect(
    (await readWeeklySummary(database, actors.manager, null)).report,
  ).toMatchObject({ weekStart: calendarDateFromStorage(latest.weekStart) });

  await database.task.updateMany({
    where: { id: { in: [finished.id, waiting.id] } },
    data: { isPrivate: true },
  });
  const updated = await read();
  expect(updated).toMatchObject({
    metrics: {
      done: { value: 0, change: -1 },
      late: { value: 0, change: 0 },
      blocked: { value: 0, change: 0 },
      onTime: { value: 0, change: 0 },
    },
    decisions: [],
    events: [expect.objectContaining({ id: project.id, progress: 0 })],
    highlights: [],
  });
  const exposed = JSON.stringify(updated);
  expect(exposed).not.toContain(waiting.id);
  expect(exposed).not.toContain(finished.id);
});

test("rechecks the current role and validates requested weeks", async () => {
  await expect(readWeeklySummary(database, null, week)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await expect(
    readWeeklySummary(database, actors.outsider, week),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  for (const invalid of ["tomorrow", "2026-07-20", "2026-02-30"]) {
    await expect(
      readWeeklySummary(database, actors.admin, invalid),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
  await expect(
    readWeeklySummary(database, actors.executive, week),
  ).resolves.toEqual({ actorId: actors.executive.id, report: null });
  await publish(week, false);
  await database.user.update({
    where: { id: actors.manager.id },
    data: { role: "MEMBER" },
  });
  await expect(
    readWeeklySummary(database, actors.manager, week),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});
