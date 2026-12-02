import { afterAll, beforeAll, expect, test } from "vitest";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  deleteTask,
  getTask,
  updateTask,
} from "../../src/server/services/tasks";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("recurrence-occurrences");
const { database, fixtureTask } = fixtures;
const recurrenceId = `${fixtures.prefix}-pattern`;
let actors: TaskActors;

beforeAll(async () => {
  await fixtures.connect();
  actors = await fixtures.createActors();
}, 30_000);
afterAll(async () => {
  try {
    await database.recurrenceOccurrence.deleteMany({
      where: { recurrenceId: { startsWith: fixtures.prefix } },
    });
    await database.recurrence.deleteMany({
      where: { id: { startsWith: fixtures.prefix } },
    });
    await fixtures.cleanup();
  } finally {
    await fixtures.dispose();
  }
});

test("claims each nominal occurrence once and keeps receipts when tasks are deleted", async () => {
  const { owner, creator } = actors;
  const dueDate = calendarDateToStorage("2026-12-15");
  const nominalDates = ["2026-12-16", "2026-12-17", "2026-12-18"].map(
    calendarDateToStorage,
  );
  await database.recurrence.create({
    data: {
      id: recurrenceId,
      ownerId: owner.id,
      title: "Recurring fixture",
      weekdays: [3, 4, 5],
      nextDate: nominalDates[0],
    },
  });
  const firstTask = await fixtureTask({
    recurrenceId,
    dueDate,
    createdAt: instant,
  });
  const secondTask = await fixtureTask({ recurrenceId, dueDate });
  const receipts = nominalDates.map((nominalDate, index) => ({
    recurrenceId,
    nominalDate,
    dueDate,
    taskId: index === 2 ? secondTask.id : firstTask.id,
    createdAt: instant,
  }));

  const claims = await Promise.all(
    [receipts[0], receipts[0]].map((data) =>
      database.recurrenceOccurrence.createMany({ data, skipDuplicates: true }),
    ),
  );
  expect(claims.map(({ count }) => count).sort()).toEqual([0, 1]);
  await expect(
    database.recurrenceOccurrence.createMany({ data: receipts.slice(1) }),
  ).resolves.toEqual({ count: 2 });

  await deleteTask(database, creator, firstTask.id, clock);
  await expect(
    database.task.findUnique({ where: { id: firstTask.id } }),
  ).resolves.toBeNull();
  await expect(
    database.recurrenceOccurrence.createMany({
      data: { ...receipts[0], taskId: secondTask.id },
      skipDuplicates: true,
    }),
  ).resolves.toEqual({ count: 0 });

  const saved = await database.recurrence.findUniqueOrThrow({
    where: { id: recurrenceId },
    select: {
      nextDate: true,
      tasks: { select: { id: true } },
      occurrences: { where: { dueDate }, orderBy: { nominalDate: "asc" } },
    },
  });
  expect(saved).toEqual({
    nextDate: nominalDates[0],
    tasks: [{ id: secondTask.id }],
    occurrences: receipts,
  });
});

test("making the source private protects future repeats, while hiding one copy affects only that copy", async () => {
  const { owner, admin } = actors;
  const source = await fixtureTask({
    creatorId: owner.id,
    requesterId: owner.id,
  });
  const series = await database.recurrence.create({
    data: {
      id: `${fixtures.prefix}-privacy`,
      ownerId: owner.id,
      sourceTaskId: source.id,
      title: source.title,
      weekdays: [1],
      nextDate: calendarDateToStorage("2026-11-02"),
      tasks: { connect: { id: source.id } },
    },
  });
  const copy = await fixtureTask({
    creatorId: owner.id,
    requesterId: owner.id,
    recurrenceId: series.id,
  });
  const seriesPrivacy = () =>
    database.recurrence.findUniqueOrThrow({
      where: { id: series.id },
      select: { isPrivate: true },
    });

  await updateTask(database, owner, copy.id, { isPrivate: true }, clock);
  await expect(seriesPrivacy()).resolves.toEqual({ isPrivate: false });
  await updateTask(database, owner, source.id, { isPrivate: true }, clock);
  await expect(seriesPrivacy()).resolves.toEqual({ isPrivate: true });
  await expect(getTask(database, admin, source.id)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  await updateTask(database, owner, source.id, { isPrivate: false }, clock);
  await expect(seriesPrivacy()).resolves.toEqual({ isPrivate: true });
});
