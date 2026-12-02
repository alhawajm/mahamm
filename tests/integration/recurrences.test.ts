import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  getTaskRecurrence,
  updateTaskRecurrence,
} from "../../src/server/services/recurrences";
import { deleteTask } from "../../src/server/services/tasks";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("recurrence-definition");
const { database, fixtureTask } = fixtures;
const savedInput = { action: "SAVE", weekdays: [0], everyNWeeks: 2 } as const;
const noSchedule = { canManage: true, rule: null };
const inaccessible = { canManage: false, rule: null };
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.recurrenceOccurrence.deleteMany({
    where: { recurrence: { ownerId: { startsWith: fixtures.prefix } } },
  });
  await database.recurrence.deleteMany({
    where: { ownerId: { startsWith: fixtures.prefix } },
  });
  await database.holiday.deleteMany({ where: { nameEn: fixtures.prefix } });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

async function savedRule(taskId: string) {
  const task = await database.task.findUniqueOrThrow({
    where: { id: taskId },
    select: { recurrence: true },
  });
  if (!task.recurrence) throw new Error("Expected a saved recurrence fixture.");
  return task.recurrence;
}

test("only the task owner can start a repeat and only the task owner and series owner can manage it", async () => {
  const task = await fixtureTask();
  await expect(
    getTaskRecurrence(database, actors.owner, task.id),
  ).resolves.toEqual(noSchedule);
  for (const person of [
    actors.creator,
    actors.requester,
    actors.manager,
    actors.admin,
  ]) {
    await expect(getTaskRecurrence(database, person, task.id)).resolves.toEqual(
      inaccessible,
    );
    await expect(
      updateTaskRecurrence(database, person, task.id, savedInput, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  }
  await updateTaskRecurrence(
    database,
    actors.owner,
    task.id,
    savedInput,
    clock,
  );
  const recurrence = await savedRule(task.id);
  await database.task.update({
    where: { id: task.id },
    data: { ownerId: actors.requester.id },
  });
  for (const person of [actors.owner, actors.requester, actors.manager]) {
    await expect(getTaskRecurrence(database, person, task.id)).resolves.toEqual(
      inaccessible,
    );
    await expect(
      updateTaskRecurrence(
        database,
        person,
        task.id,
        { action: "STOP" },
        clock,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  }
  await expect(savedRule(task.id)).resolves.toEqual(recurrence);
});

test("starts on the coming selected weekday and snapshots the original task with an unchecked checklist", async () => {
  const project = await fixtures.fixtureProject();
  const task = await fixtureTask({
    projectId: project.id,
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    dueDate: calendarDateToStorage("2026-10-29"),
  });
  await database.checklistItem.createMany({
    data: [
      { taskId: task.id, text: "Later step", done: false, sortKey: "b" },
      { taskId: task.id, text: "Earlier step", done: true, sortKey: "a" },
    ],
  });
  await expect(
    updateTaskRecurrence(database, actors.owner, task.id, savedInput, clock),
  ).resolves.toEqual({
    canManage: true,
    rule: { weekdays: [0], everyNWeeks: 2, nextDueDate: "2026-11-01" },
  });
  const recurrence = await savedRule(task.id);
  expect(recurrence).toMatchObject({
    ownerId: actors.owner.id,
    sourceTaskId: task.id,
    projectId: project.id,
    title: task.title,
    isPrivate: true,
    checklist: ["Earlier step", "Later step"],
    nextDate: calendarDateToStorage("2026-11-01"),
  });
  await expect(
    getTaskRecurrence(database, actors.manager, task.id),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  const pending = await fixtureTask({ acceptance: "PENDING" });
  await expect(
    updateTaskRecurrence(database, actors.owner, pending.id, savedInput, clock),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
});

test("deleting the last task stops its schedule, and other copies keep it available", async () => {
  const source = await fixtureTask({
    creatorId: actors.owner.id,
    createdAt: instant,
  });
  await updateTaskRecurrence(
    database,
    actors.owner,
    source.id,
    savedInput,
    clock,
  );
  const recurrence = await savedRule(source.id);
  const other = await fixtureTask({
    creatorId: actors.owner.id,
    recurrenceId: recurrence.id,
    createdAt: instant,
  });

  await deleteTask(database, actors.owner, other.id, clock);
  await expect(
    getTaskRecurrence(database, actors.owner, source.id),
  ).resolves.toMatchObject({
    rule: { weekdays: [0] },
  });
  await deleteTask(database, actors.owner, source.id, clock);
  await expect(
    database.recurrence.findUniqueOrThrow({
      where: { id: recurrence.id },
      select: { active: true },
    }),
  ).resolves.toEqual({ active: false });
});

test("uses the current Bahrain day and skips first nominal dates that would land on the anchor", async () => {
  await database.holiday.createMany({
    data: {
      date: calendarDateToStorage("2026-11-08"),
      nameEn: fixtures.prefix,
      nameAr: "عطلة للاختبار",
    },
    skipDuplicates: true,
  });
  const task = await fixtureTask({
    dueDate: calendarDateToStorage("2026-11-05"),
  });
  await expect(
    updateTaskRecurrence(database, actors.owner, task.id, savedInput, clock),
  ).resolves.toMatchObject({ rule: { nextDueDate: "2026-11-15" } });
  const olderTask = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-21"),
  });
  await expect(
    updateTaskRecurrence(
      database,
      actors.owner,
      olderTask.id,
      { action: "SAVE", weekdays: [3], everyNWeeks: 1 },
      clock,
    ),
  ).resolves.toMatchObject({ rule: { nextDueDate: "2026-11-04" } });
});

test("concurrent equal saves create one definition, and a no-op preserves its advanced cursor", async () => {
  const task = await fixtureTask();
  const input = { action: "SAVE", weekdays: [4, 0], everyNWeeks: 2 };
  const outcomes = await Promise.all([
    updateTaskRecurrence(database, actors.owner, task.id, input, clock),
    updateTaskRecurrence(
      database,
      actors.owner,
      task.id,
      { ...input, weekdays: [0, 4] },
      clock,
    ),
  ]);
  expect(outcomes[0]).toEqual(outcomes[1]);
  await expect(
    database.recurrence.count({ where: { sourceTaskId: task.id } }),
  ).resolves.toBe(1);
  const recurrence = await savedRule(task.id);
  const cursor = calendarDateToStorage("2026-11-12");
  await database.recurrence.update({
    where: { id: recurrence.id },
    data: { nextDate: cursor },
  });
  await expect(
    updateTaskRecurrence(database, actors.owner, task.id, input, clock),
  ).resolves.toMatchObject({ rule: { nextDueDate: "2026-11-12" } });
  await expect(savedRule(task.id)).resolves.toEqual({
    ...recurrence,
    nextDate: cursor,
  });
  const events = await fixtures.activity(task.id);
  expect(events.map(({ type, data }) => ({ type, data }))).toEqual([
    { type: "UPDATED", data: { fields: ["recurrence"] } },
  ]);
});

test("stopping and editing from a historical copy preserve the original template and occurrence history", async () => {
  const task = await fixtureTask({
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
  });
  await updateTaskRecurrence(
    database,
    actors.owner,
    task.id,
    savedInput,
    clock,
  );
  const recurrence = await savedRule(task.id);
  const copy = await fixtureTask({
    title: "Edited public copy",
    recurrenceId: recurrence.id,
    dueDate: calendarDateToStorage("2026-11-05"),
  });
  const historicalReceipt = await database.recurrenceOccurrence.create({
    data: {
      recurrenceId: recurrence.id,
      nominalDate: calendarDateToStorage("2026-10-25"),
      dueDate: calendarDateToStorage("2026-10-25"),
      taskId: copy.id,
      createdAt: instant,
    },
  });

  await expect(
    updateTaskRecurrence(
      database,
      actors.owner,
      copy.id,
      { action: "STOP" },
      clock,
    ),
  ).resolves.toEqual(noSchedule);
  await expect(
    getTaskRecurrence(database, actors.owner, task.id),
  ).resolves.toEqual(noSchedule);
  await expect(savedRule(copy.id)).resolves.toEqual({
    ...recurrence,
    active: false,
  });
  await expect(
    updateTaskRecurrence(
      database,
      actors.owner,
      copy.id,
      { action: "SAVE", weekdays: [1], everyNWeeks: 4 },
      clock,
    ),
  ).resolves.toMatchObject({ rule: { nextDueDate: "2026-11-09" } });
  await expect(savedRule(task.id)).resolves.toEqual({
    ...recurrence,
    weekdays: [1],
    everyNWeeks: 4,
    nextDate: calendarDateToStorage("2026-11-09"),
  });
  await expect(
    database.recurrenceOccurrence.findMany({
      where: { recurrenceId: recurrence.id },
    }),
  ).resolves.toEqual([historicalReceipt]);
});
