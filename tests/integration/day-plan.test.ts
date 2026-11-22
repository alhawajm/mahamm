import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { fixedClock } from "../../src/lib/clock";
import {
  dayPlanContextSchema,
  type DayPlanInput,
  type DayPlanTask,
} from "../../src/lib/day-plan";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  getDayPlanContext,
  readDayPlanPrompt,
  startDayPlan,
} from "../../src/server/services/day-plan";
import { taskTransaction } from "../../src/server/services/task-transaction";
import {
  before,
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("day-plan");
const { database, fixtureTask, activity, wrappedTransactions } = fixtures;
const today = "2026-10-28";
const late = calendarDateToStorage("2026-10-26");
const far = calendarDateToStorage("2026-11-08");
const storedToday = calendarDateToStorage(today);
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.dayPlan.deleteMany({
    where: { userId: { startsWith: fixtures.prefix } },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

const version = (task: DayPlanTask) => ({
  taskId: task.id,
  updatedAt: task.updatedAt,
});
const empty = (actorId: string): DayPlanInput => ({
  actorId,
  date: today,
  submissionId: randomUUID(),
  decisions: [],
  selections: [],
});
const saved = (userId: string) =>
  database.dayPlan.findUnique({
    where: { userId_date: { userId, date: storedToday } },
  });

test("context exposes only own accepted open work, prioritizes suggestions and never leaks another private task", async () => {
  const own = await fixtureTask({
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    dueDate: late,
  });
  const clockBoundary = await fixtureTask({
    dueDate: storedToday,
    dueTime: "10:00",
  });
  const deadlinePassed = await fixtureTask({
    dueDate: storedToday,
    dueTime: "09:59",
  });
  const weekly = await fixtureTask({});
  const working = await fixtureTask({ status: "IN_PROGRESS", dueDate: far });
  const urgent = await fixtureTask({ priority: "URGENT", dueDate: far });
  await fixtureTask({ dueDate: far });
  await fixtureTask({
    ownerId: actors.outsider.id,
    isPrivate: true,
    title: "Hidden private task",
    creatorId: actors.outsider.id,
    requesterId: actors.outsider.id,
    dueDate: late,
  });
  await fixtureTask({
    ownerId: actors.outsider.id,
    requesterId: actors.owner.id,
    dueDate: late,
  });
  for (const acceptance of ["PENDING", "DECLINED"] as const)
    await fixtureTask({ acceptance, dueDate: late });
  for (const status of ["DONE", "DROPPED"] as const)
    await fixtureTask({ status, dueDate: late });
  const data = dayPlanContextSchema.parse(
    await getDayPlanContext(database, actors.owner, clock),
  );
  expect(data).toMatchObject({
    actorId: actors.owner.id,
    today,
    plannedAt: null,
    workingDay: true,
    usualCompleted: null,
    people: [],
  });
  expect(data.overdue.map(({ id }) => id)).toEqual([own.id, deadlinePassed.id]);
  expect(data.overdue[0]).toMatchObject({
    isPrivate: true,
    dueDate: "2026-10-26",
    canHandOver: false,
  });
  expect(data.suggestions.map(({ id, reason }) => [id, reason])).toEqual([
    [working.id, "IN_PROGRESS"],
    [clockBoundary.id, "DUE_TODAY"],
    [weekly.id, "DUE_THIS_WEEK"],
    [urgent.id, "HIGH_PRIORITY"],
  ]);
  expect(JSON.stringify(data)).not.toMatch(
    /Hidden private task|searchText|microsoftOid|Original context/,
  );
  for (const actor of [
    actors.outsider,
    actors.manager,
    actors.executive,
    actors.admin,
  ]) {
    const another = await getDayPlanContext(database, actor, clock);
    expect(
      [...another.overdue, ...another.suggestions].some(
        ({ id }) => id === own.id,
      ),
    ).toBe(false);
  }
});

test("saves the full plan after noon, preserves TODAY's deadline, and replays only exact drafts", async () => {
  const ownerId = actors.manager.id;
  const keep = await fixtureTask({ ownerId, dueDate: late, dueTime: "15:45" });
  const reschedule = await fixtureTask({
    ownerId,
    dueDate: late,
    dueTime: "17:30",
  });
  const handOver = await fixtureTask({ ownerId, dueDate: late });
  const drop = await fixtureTask({
    ownerId,
    dueDate: late,
    isBlocked: true,
    blockedReason: "Fixture",
    blockedSince: before,
  });
  const chosen = await fixtureTask({ ownerId, dueDate: storedToday });
  const data = await getDayPlanContext(database, actors.manager, clock);
  function base(id: string) {
    return version(data.overdue.find((task) => task.id === id)!);
  }
  expect(data.people).toContainEqual(
    expect.objectContaining({ id: actors.outsider.id }),
  );
  const input: DayPlanInput = {
    ...empty(ownerId),
    decisions: [
      { ...base(keep.id), action: "TODAY" },
      { ...base(reschedule.id), action: "NEW_DATE", dueDate: "2026-10-29" },
      {
        ...base(handOver.id),
        action: "HAND_OVER",
        ownerId: actors.outsider.id,
      },
      { ...base(drop.id), action: "DROP", reason: "Replaced" },
    ],
    selections: [version(data.suggestions.find(({ id }) => id === chosen.id)!)],
  };
  const afterNoon = new Date("2026-10-28T09:01:00.000Z");
  const result = await startDayPlan(
    database,
    actors.manager,
    input,
    fixedClock(afterNoon),
  );
  expect(result).toEqual({ date: today, plannedAt: afterNoon.toISOString() });
  expect(await startDayPlan(database, actors.manager, input, clock)).toEqual(
    result,
  );
  await expect(
    startDayPlan(database, actors.manager, { ...input, selections: [] }, clock),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    startDayPlan(
      database,
      actors.manager,
      { ...input, submissionId: randomUUID() },
      clock,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const task = (id: string) => database.task.findUnique({ where: { id } });
  expect(await task(keep.id)).toMatchObject({
    plannedDate: storedToday,
    dueDate: late,
    dueTime: "15:45",
    lastActivityAt: afterNoon,
  });
  expect(await task(chosen.id)).toMatchObject({
    plannedDate: storedToday,
    lastActivityAt: afterNoon,
  });
  expect(await task(reschedule.id)).toMatchObject({
    plannedDate: null,
    dueDate: calendarDateToStorage("2026-10-29"),
    dueTime: "17:30",
  });
  expect(await task(handOver.id)).toMatchObject({
    plannedDate: null,
    ownerId: actors.outsider.id,
    acceptance: "ACCEPTED",
  });
  expect(await task(drop.id)).toMatchObject({
    plannedDate: null,
    status: "DROPPED",
    dropReason: "Replaced",
    isBlocked: false,
  });
  expect(await activity(keep.id)).toEqual([
    expect.objectContaining({ type: "PLANNED", data: { date: today } }),
  ]);
  expect(await activity(reschedule.id)).toEqual([
    expect.objectContaining({ type: "DUE_CHANGED" }),
  ]);
  expect(await activity(handOver.id)).toEqual([
    expect.objectContaining({ type: "OWNER_CHANGED" }),
  ]);
  expect((await activity(drop.id)).map(({ type }) => type).sort()).toEqual([
    "DROPPED",
    "UNBLOCKED",
  ]);
  expect(await saved(ownerId)).toMatchObject({
    date: storedToday,
    plannedAt: afterNoon,
  });
  const prompt = await taskTransaction(database, (transaction) =>
    readDayPlanPrompt(transaction, ownerId, instant, new Set()),
  );
  expect(prompt).toBeNull();
});

test("stale changes, newly overdue work, actor switches and cross-day drafts are rejected before writing", async () => {
  const old = await fixtureTask({ dueDate: late });
  const data = await getDayPlanContext(database, actors.owner, clock);
  const input: DayPlanInput = {
    ...empty(actors.owner.id),
    decisions: [{ ...version(data.overdue[0]), action: "TODAY" }],
  };
  await expect(
    startDayPlan(
      database,
      actors.owner,
      { ...input, actorId: actors.admin.id },
      clock,
    ),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    startDayPlan(
      database,
      actors.owner,
      { ...input, date: "2026-10-27" },
      clock,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await database.task.update({
    where: { id: old.id },
    data: { dueTime: "11:00", updatedAt: instant },
  });
  await expect(
    startDayPlan(database, actors.owner, input, clock),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const refreshed = await getDayPlanContext(database, actors.owner, clock);
  const fresh: DayPlanInput = {
    ...input,
    decisions: [{ ...version(refreshed.overdue[0]), action: "TODAY" }],
  };
  await fixtureTask({ dueDate: late });
  await expect(
    startDayPlan(database, actors.owner, fresh, clock),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await saved(actors.owner.id)).toBeNull();
  expect(await activity(old.id)).toEqual([]);
});

test("later invalid decisions roll back earlier due date changes and the whole plan reservation", async () => {
  const first = await fixtureTask({ dueDate: late });
  const second = await fixtureTask({ dueDate: late });
  const data = await getDayPlanContext(database, actors.owner, clock);
  function base(id: string) {
    return version(data.overdue.find((task) => task.id === id)!);
  }
  const input: DayPlanInput = {
    ...empty(actors.owner.id),
    decisions: [
      { ...base(first.id), action: "NEW_DATE", dueDate: "2026-10-29" },
      { ...base(second.id), action: "HAND_OVER", ownerId: actors.outsider.id },
    ],
  };
  await fixtures.unchangedAfterRejection(
    first,
    () => startDayPlan(database, actors.owner, input, clock),
    "CONFLICT",
  );
  expect(await saved(actors.owner.id)).toBeNull();
  const forbidden = input.decisions[1];
  const invalid = {
    ...input,
    decisions: [
      input.decisions[0],
      {
        taskId: forbidden.taskId,
        updatedAt: forbidden.updatedAt,
        action: "NEW_DATE",
        dueDate: "2026-10-25",
      },
    ],
  };
  await fixtures.unchangedAfterRejection(
    first,
    () => startDayPlan(database, actors.owner, invalid, clock),
    "INVALID_INPUT",
  );
  expect(await saved(actors.owner.id)).toBeNull();
  const failAudit = wrappedTransactions((transaction) => {
    transaction.activity.createMany = () => {
      throw new Error("fixture plan audit rollback");
    };
    return transaction;
  });
  const valid = {
    ...input,
    decisions: [input.decisions[0], { ...base(second.id), action: "TODAY" }],
  };
  await fixtures.unchangedAfterRejection(
    first,
    () => startDayPlan(failAudit, actors.owner, valid, clock),
    "UNAVAILABLE",
  );
  expect(await saved(actors.owner.id)).toBeNull();
});

test("losing handover permission keeps the plan open for rereading its eligible choices", async () => {
  const ownerId = actors.manager.id;
  const task = await fixtureTask({ ownerId, dueDate: late });
  const initial = await getDayPlanContext(database, actors.manager, clock);
  expect(initial.overdue[0]).toMatchObject({ id: task.id, canHandOver: true });
  const input: DayPlanInput = {
    ...empty(ownerId),
    decisions: [
      {
        ...version(initial.overdue[0]),
        action: "HAND_OVER",
        ownerId: actors.outsider.id,
      },
    ],
  };
  await database.user.update({
    where: { id: ownerId },
    data: { role: "MEMBER" },
  });
  await fixtures.unchangedAfterRejection(
    task,
    () => startDayPlan(database, actors.manager, input, clock),
    "CONFLICT",
  );
  const latest = await getDayPlanContext(database, actors.manager, clock);
  expect(latest.overdue[0]).toMatchObject({
    ...initial.overdue[0],
    canHandOver: false,
  });
  expect(await saved(ownerId)).toBeNull();
});

test("concurrent identical submissions converge, and competing drafts cannot both apply", async () => {
  const work = await fixtureTask({ dueDate: storedToday });
  const { suggestions } = await getDayPlanContext(
    database,
    actors.owner,
    clock,
  );
  const input = {
    ...empty(actors.owner.id),
    selections: [version(suggestions[0])],
  };
  const exact = await Promise.all([
    startDayPlan(database, actors.owner, input, clock),
    startDayPlan(database, actors.owner, input, clock),
  ]);
  expect(exact[0]).toEqual(exact[1]);
  expect(await activity(work.id)).toEqual([
    expect.objectContaining({ type: "PLANNED" }),
  ]);
  const competing = await Promise.allSettled([
    startDayPlan(database, actors.outsider, empty(actors.outsider.id), clock),
    startDayPlan(database, actors.outsider, empty(actors.outsider.id), clock),
  ]);
  expect(competing.map(({ status }) => status).sort()).toEqual([
    "fulfilled",
    "rejected",
  ]);
  expect(competing.find(({ status }) => status === "rejected")).toMatchObject({
    reason: { code: "CONFLICT" },
  });
  expect(
    await database.dayPlan.count({ where: { userId: actors.outsider.id } }),
  ).toBe(1);
});

test("forecast counts only own accepted completions in elapsed history and initializes a missing plan prompt", async () => {
  await database.user.update({
    where: { id: actors.owner.id },
    data: { onboardedAt: new Date("2026-09-01T07:00:00.000Z") },
  });
  const completions = [
    "2026-10-04",
    "2026-10-05",
    "2026-10-06",
    "2026-10-07",
    "2026-10-08",
    "2026-10-11",
    "2026-10-12",
    "2026-10-13",
    "2026-10-14",
    "2026-10-15",
    "2026-10-18",
    "2026-10-19",
    "2026-10-20",
    "2026-10-21",
    "2026-10-22",
    "2026-10-25",
    "2026-10-26",
    "2026-10-27",
  ];
  for (const date of completions)
    await fixtureTask({
      status: "DONE",
      completedAt: new Date(`${date}T07:00:00Z`),
      isPrivate: true,
      creatorId: actors.owner.id,
      requesterId: actors.owner.id,
    });
  await fixtureTask({ status: "DONE", completedAt: instant });
  await fixtureTask({
    ownerId: actors.outsider.id,
    status: "DONE",
    completedAt: new Date("2026-10-15T07:00:00Z"),
  });
  expect(
    (await getDayPlanContext(database, actors.owner, clock)).usualCompleted,
  ).toBe(1);
  expect(
    (await getDayPlanContext(database, actors.outsider, clock)).usualCompleted,
  ).toBeNull();
  const prompt = await taskTransaction(database, (transaction) =>
    readDayPlanPrompt(transaction, actors.owner.id, instant, new Set()),
  );
  expect(prompt).toEqual({ hideAt: "2026-10-28T09:00:00.000Z" });
  const friday = fixedClock(new Date("2026-10-30T07:00:00.000Z"));
  await expect(
    startDayPlan(
      database,
      actors.outsider,
      { ...empty(actors.outsider.id), date: "2026-10-30" },
      friday,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
});
