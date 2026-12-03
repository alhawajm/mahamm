import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { normalizeForMatch } from "../../src/lib/capture/normalize";
import { fixedClock } from "../../src/lib/clock";
import { recurrenceRunWindow } from "../../src/lib/recurrence-calendar";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
  startOfWorkWeek,
} from "../../src/lib/time";
import {
  weeklySummaryNotificationPrefix,
  weeklySummaryNotificationType,
} from "../../src/lib/weekly-summary";
import { recurrenceJob, runRecurrence } from "../../src/server/jobs/recurrence";
import { runJobsTick } from "../../src/server/jobs/tick";
import { getMyTasks } from "../../src/server/services/my-tasks";
import { updateTaskRecurrence } from "../../src/server/services/recurrences";
import {
  deleteTask,
  getTask,
  updateTask,
} from "../../src/server/services/tasks";
import { clock, taskFixtures, type TaskActors } from "../helpers/task-fixtures";

const fixtures = taskFixtures("recurrence-job");
const { database, prefix } = fixtures;
const today = "2026-12-02";
const thursday = "2026-12-03";
const sunday = "2026-12-06";
const nextMonday = "2026-12-07";
const nextThursday = "2026-12-10";
const clockAt = (date: string, time = "00:10") =>
  fixedClock(deadlineInstant(date, time));
const runKey = (date: string) => `recur:${date}`;
const summaryWeek = startOfWorkWeek(today);
const summaryDate = calendarDateToStorage(summaryWeek);
const summaryNotices = {
  type: weeklySummaryNotificationType,
  dedupeKey: {
    startsWith: weeklySummaryNotificationPrefix,
    endsWith: `:${summaryWeek}`,
  },
};
const keys = [
  ...[today, thursday, nextMonday].map(runKey),
  `summary:${summaryWeek}`,
];
const heartbeats = [clockAt(today, "00:05"), clockAt(today)].map(
  (clock) => `heartbeat:${clock.now().toISOString()}`,
);
let actors: TaskActors;
let ownsKeys = false;

function fixtureRecurrence(
  overrides: Partial<Prisma.RecurrenceUncheckedCreateInput> = {},
) {
  return database.recurrence.create({
    data: {
      ownerId: actors.owner.id,
      title: "Use the new copy · تجهيز المستندات",
      checklist: ["File the draft", "Share the link"],
      weekdays: [0, 4],
      nextDate: calendarDateToStorage(thursday),
      ...overrides,
    },
  });
}

async function markHolidays(...dates: string[]) {
  await database.holiday.createMany({
    data: dates.map((date) => ({
      date: calendarDateToStorage(date),
      nameEn: prefix,
      nameAr: prefix,
    })),
  });
}

function readOccurrences(recurrenceId: string) {
  return database.recurrenceOccurrence.findMany({
    where: { recurrenceId },
    orderBy: { nominalDate: "asc" },
  });
}

function allGenerated(recurrenceId: string, sourceTaskId?: string) {
  return database.task.findMany({
    where: { recurrenceId, ...(sourceTaskId && { id: { not: sourceTaskId } }) },
    orderBy: { dueDate: "asc" },
    include: { checklist: { orderBy: { sortKey: "asc" } } },
  });
}

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  const existing = await database.jobRun.count({
    where: { runKey: { in: [...keys, ...heartbeats] } },
  });
  if (
    existing ||
    (await database.weeklySummary.findUnique({
      where: { weekStart: summaryDate },
    })) ||
    (await database.notification.count({ where: summaryNotices }))
  )
    throw new Error("The recurrence fixture keys are already in use.");
  ownsKeys = true;
  actors = await fixtures.createActors();
});
afterEach(async () => {
  const rules = { ownerId: { startsWith: prefix } };
  await database.recurrenceOccurrence.deleteMany({
    where: { recurrence: rules },
  });
  await database.recurrence.deleteMany({ where: rules });
  await database.holiday.deleteMany({
    where: { nameEn: prefix, nameAr: prefix },
  });
  if (ownsKeys) {
    await database.notification.deleteMany({ where: summaryNotices });
    await database.weeklySummary.deleteMany({
      where: { weekStart: summaryDate },
    });
    await database.jobRun.deleteMany({
      where: { runKey: { in: [...keys, ...heartbeats] } },
    });
  }
  ownsKeys = false;
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("waits for 00:10 Bahrain, consolidates holiday collisions, and copies fresh task data once", async () => {
  await markHolidays(thursday, sunday);
  const project = await fixtures.fixtureProject();
  const source = await fixtures.fixtureTask({
    projectId: project.id,
    dueDate: calendarDateToStorage("2026-12-01"),
    title: "Use the new copy · تجهيز المستندات",
    checklist: {
      create: [
        { text: "File the draft", done: true, sortKey: "a" },
        { text: "Share the link", sortKey: "b" },
      ],
    },
  });
  await expect(
    updateTaskRecurrence(
      database,
      actors.owner,
      source.id,
      { action: "SAVE", weekdays: [0, 4], everyNWeeks: 1 },
      clock,
    ),
  ).resolves.toMatchObject({ rule: { nextDueDate: today } });
  const rule = await database.recurrence.findFirstOrThrow({
    where: { sourceTaskId: source.id },
  });
  await expect(
    runJobsTick(database, clockAt(today, "00:09")),
  ).resolves.toMatchObject({ recurrence: null });
  expect(await allGenerated(rule.id, source.id)).toHaveLength(0);

  const atRun = clockAt(today);
  const window = recurrenceRunWindow(atRun.now())!;
  const results = await Promise.all([
    runJobsTick(database, atRun),
    runRecurrence(database, window),
  ]);
  const recurrenceResults = [results[0].recurrence, results[1]].filter(
    (value) => value?.recorded,
  );
  expect(recurrenceResults).toEqual([
    { runKey: runKey(today), recorded: true, created: 1 },
  ]);
  await expect(runRecurrence(database, window)).resolves.toEqual({
    runKey: runKey(today),
    recorded: false,
    created: 0,
  });

  const generated = await allGenerated(rule.id, source.id);
  expect(generated).toHaveLength(1);
  const [task] = generated;
  expect(task).toMatchObject({
    title: rule.title,
    searchText: normalizeForMatch(rule.title),
    ownerId: actors.owner.id,
    requesterId: actors.owner.id,
    creatorId: actors.owner.id,
    projectId: project.id,
    isPrivate: false,
    status: "TODO",
    acceptance: "ACCEPTED",
    dueDate: calendarDateToStorage(today),
    description: null,
    plannedDate: null,
    createdAt: window.now,
    updatedAt: window.now,
  });
  expect(task.checklist.map(({ text, done }) => ({ text, done }))).toEqual([
    { text: "File the draft", done: false },
    { text: "Share the link", done: false },
  ]);
  expect((await getMyTasks(database, actors.owner)).tasks).toContainEqual(
    expect.objectContaining({
      id: task.id,
      dueDate: today,
      status: "TODO",
      latestNote: null,
    }),
  );
  expect(await fixtures.activity(task.id)).toEqual([
    expect.objectContaining({
      type: "CREATED",
      actorId: null,
      data: {},
      createdAt: window.now,
    }),
  ]);
  expect(
    (await readOccurrences(rule.id)).map(({ nominalDate, dueDate, taskId }) => [
      calendarDateFromStorage(nominalDate),
      calendarDateFromStorage(dueDate),
      taskId,
    ]),
  ).toEqual([
    [thursday, today, task.id],
    [sunday, today, task.id],
  ]);
  expect(
    (await database.recurrence.findUniqueOrThrow({ where: { id: rule.id } }))
      .nextDate,
  ).toEqual(calendarDateToStorage(nextThursday));
  expect(
    await database.jobRun.findUnique({ where: { runKey: runKey(today) } }),
  ).toMatchObject({
    job: recurrenceJob,
    ok: true,
    details: { created: 1 },
  });
});

test.each(["delete", "reschedule"] as const)(
  "keeps the original due-slot receipt after a task is changed (%s)",
  async (change) => {
    await markHolidays(thursday);
    const rule = await fixtureRecurrence();
    const first = clockAt(today);
    await runRecurrence(database, recurrenceRunWindow(first.now())!);
    const [created] = await allGenerated(rule.id);
    if (change === "delete")
      await deleteTask(database, actors.owner, created.id, first);
    else
      await updateTask(
        database,
        actors.owner,
        created.id,
        { dueDate: nextMonday },
        first,
      );

    await markHolidays(sunday);
    await database.recurrence.update({
      where: { id: rule.id },
      data: { nextDate: calendarDateToStorage(thursday) },
    });
    const result = await runRecurrence(
      database,
      recurrenceRunWindow(clockAt(thursday).now())!,
    );
    expect(result.created).toBe(0);
    expect(
      (await readOccurrences(rule.id)).map(
        ({ nominalDate, dueDate, taskId }) => [
          calendarDateFromStorage(nominalDate),
          calendarDateFromStorage(dueDate),
          taskId,
        ],
      ),
    ).toEqual([
      [thursday, today, created.id],
      [sunday, today, created.id],
    ]);
    const tasks = await allGenerated(rule.id);
    if (change === "delete") expect(tasks).toHaveLength(0);
    else
      expect(tasks).toEqual([
        expect.objectContaining({
          id: created.id,
          dueDate: calendarDateToStorage(nextMonday),
        }),
      ]);
  },
);

test("leaves unavailable series pending and catches up on later runs without exposing private work", async () => {
  const [project, privateRule, stoppedRule] = await Promise.all([
    fixtures.fixtureProject("ARCHIVED"),
    fixtureRecurrence({
      isPrivate: true,
      ownerId: actors.creator.id,
      checklist: [],
    }),
    fixtureRecurrence({ active: false }),
  ]);
  const inArchived = await fixtureRecurrence({ projectId: project.id });
  await database.user.update({
    where: { id: actors.creator.id },
    data: { active: false },
  });
  await runRecurrence(database, recurrenceRunWindow(clockAt(thursday).now())!);
  for (const rule of [privateRule, stoppedRule, inArchived]) {
    expect(await readOccurrences(rule.id)).toHaveLength(0);
    expect(
      await database.recurrence.findUnique({ where: { id: rule.id } }),
    ).toMatchObject({ nextDate: calendarDateToStorage(thursday) });
  }

  await database.user.update({
    where: { id: actors.creator.id },
    data: { active: true },
  });
  await database.project.update({
    where: { id: project.id },
    data: { status: "ACTIVE" },
  });
  const clock = clockAt(nextMonday);
  // The outage/disabled period is caught up from the nominal cursor, including Sunday.
  await expect(
    runRecurrence(database, recurrenceRunWindow(clock.now())!),
  ).resolves.toEqual({
    runKey: runKey(nextMonday),
    recorded: true,
    created: 2,
  });
  expect(await allGenerated(inArchived.id)).toHaveLength(2);
  expect(await allGenerated(stoppedRule.id)).toHaveLength(0);
  const personal = await allGenerated(privateRule.id);
  expect(personal).toHaveLength(2);
  for (const task of personal) {
    expect(task.checklist).toEqual([]);
    await expect(
      getTask(database, actors.creator, task.id),
    ).resolves.toMatchObject({ isPrivate: true });
    await expect(
      getTask(database, actors.admin, task.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  }
  expect(
    await database.jobRun.findUnique({ where: { runKey: runKey(nextMonday) } }),
  ).toMatchObject({ details: { created: 2 } });
});

test("rolls back the entire failed run and recovers with the same daily key after a template is fixed", async () => {
  await markHolidays(thursday);
  const valid = await fixtureRecurrence({ id: `${prefix}-a` });
  const invalid = await fixtureRecurrence({
    id: `${prefix}-z`,
    checklist: [8],
  });
  const atRun = clockAt(today);
  await expect(runJobsTick(database, atRun)).resolves.toMatchObject({
    recurrence: null,
    failures: [recurrenceJob],
  });
  expect(
    await database.jobRun.findUnique({ where: { runKey: runKey(today) } }),
  ).toMatchObject({ job: recurrenceJob, ok: false, details: null });
  for (const rule of [valid, invalid]) {
    expect(await readOccurrences(rule.id)).toHaveLength(0);
    expect(await allGenerated(rule.id)).toHaveLength(0);
    expect(
      await database.recurrence.findUnique({ where: { id: rule.id } }),
    ).toMatchObject({ nextDate: calendarDateToStorage(thursday) });
  }
  await database.recurrence.update({
    where: { id: invalid.id },
    data: { checklist: ["Ready"] },
  });
  await expect(runJobsTick(database, atRun)).resolves.toMatchObject({
    recurrence: { runKey: runKey(today), recorded: true, created: 2 },
    failures: [],
  });
  expect(
    await database.jobRun.findUnique({ where: { runKey: runKey(today) } }),
  ).toMatchObject({
    job: recurrenceJob,
    ok: true,
    details: { created: 2, recoveredFromFailure: true },
  });
  for (const rule of [valid, invalid])
    expect(await allGenerated(rule.id)).toHaveLength(1);
});
