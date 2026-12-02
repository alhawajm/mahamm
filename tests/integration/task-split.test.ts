import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import ar from "../../messages/ar.json";
import type { Task } from "../../src/generated/prisma/client";
import { calendarDateToStorage } from "../../src/lib/time";
import { taskDecisionRevision } from "../../src/server/services/task-decisions";
import {
  applyTaskSplit,
  splitMyDayTask,
} from "../../src/server/services/task-split";
import { getTask } from "../../src/server/services/tasks";
import {
  before,
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("task-split");
const {
  database,
  fixtureTask,
  fixtureProject,
  activity,
  unchangedAfterRejection,
} = fixtures;
const overdueDate = calendarDateToStorage("2026-10-27");
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

function splitInput(task: Task) {
  return {
    title: "Confirm one booking",
    dueDate: "2026-10-28",
    decisionId: randomUUID(),
    revision: taskDecisionRevision(task),
  };
}

test("atomically closes private work and concurrent retries create exactly one private follow-up", async () => {
  const project = await fixtureProject();
  await database.user.update({
    where: { id: actors.owner.id },
    data: { locale: "ar" },
  });
  const source = await fixtureTask({
    dueDate: overdueDate,
    dueTime: "08:00",
    plannedDate: overdueDate,
    projectId: project.id,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    priority: "HIGH",
    status: "IN_PROGRESS",
    startedAt: before,
    isPrivate: true,
    isBlocked: true,
    blockedReason: "Awaiting the response",
    blockedSince: before,
    rolloverCount: 3,
  });
  await database.checklistItem.create({
    data: { taskId: source.id, text: "Original step", sortKey: "a0" },
  });
  await database.comment.create({
    data: {
      taskId: source.id,
      authorId: actors.owner.id,
      body: "Original note",
      createdAt: before,
    },
  });
  const input = splitInput(source);
  const split = (body = input) =>
    splitMyDayTask(database, actors.owner, source.id, body, clock);
  const [closed, replayed] = await Promise.all([split(), split()]);
  expect(closed).toMatchObject({
    id: source.id,
    status: "DROPPED",
    dropReason: ar.TaskDetail.splitReason,
    droppedAt: instant,
    description: source.description,
    ownerId: source.ownerId,
    dueDate: overdueDate,
  });
  expect(replayed).toEqual(closed);
  await expect(
    split({ ...input, title: "Different request" }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    split({ ...input, decisionId: randomUUID() }),
  ).rejects.toMatchObject({ code: "CONFLICT" });

  const followUps = await database.task.findMany({
    where: { ownerId: source.ownerId, id: { not: source.id } },
    include: { checklist: true, comments: true },
  });
  expect(followUps).toHaveLength(1);
  const [followUp] = followUps;
  expect(followUp).toMatchObject({
    title: input.title,
    ownerId: source.ownerId,
    requesterId: source.requesterId,
    projectId: source.projectId,
    priority: source.priority,
    isPrivate: true,
    status: "TODO",
    acceptance: "ACCEPTED",
    dueDate: calendarDateToStorage(input.dueDate),
    dueTime: null,
    plannedDate: null,
    description: null,
    recurrenceId: null,
    isBlocked: false,
    startedAt: null,
    rolloverCount: 0,
    checklist: [],
    comments: [],
  });
  const history = await activity(source.id);
  expect(history).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "DROPPED" }),
      expect.objectContaining({
        type: "UNBLOCKED",
        data: { byClosing: true, durationMs: 60 * 60_000 },
      }),
      expect.objectContaining({
        type: "SPLIT_INTO",
        data: { followUpTaskId: followUp.id },
      }),
      expect.objectContaining({
        type: "MY_DAY_SPLIT_RECEIPT",
        data: { requestHash: expect.stringMatching(/^[a-f0-9]{64}$/u) },
      }),
    ]),
  );
  expect(history).toHaveLength(4);
  await expect(
    getTask(database, actors.admin, followUp.id),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(
    await database.notification.count({
      where: { taskId: { in: [source.id, followUp.id] } },
    }),
  ).toBe(0);
});

test("rejects wrong owners, stale revisions and ineligible or archived work without side effects", async () => {
  const project = await fixtureProject("ARCHIVED");
  const late = await fixtureTask({ dueDate: overdueDate });
  const notLate = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-28"),
    dueTime: "10:00",
  });
  const pending = await fixtureTask({
    dueDate: overdueDate,
    acceptance: "PENDING",
  });
  const reviewing = await fixtureTask({
    dueDate: overdueDate,
    status: "IN_REVIEW",
    reviewerId: actors.owner.id,
  });
  const archived = await fixtureTask({
    dueDate: overdueDate,
    projectId: project.id,
  });
  await unchangedAfterRejection(
    late,
    () =>
      splitMyDayTask(database, actors.admin, late.id, splitInput(late), clock),
    "FORBIDDEN",
  );
  await unchangedAfterRejection(
    late,
    () =>
      splitMyDayTask(
        database,
        actors.owner,
        late.id,
        { ...splitInput(late), revision: "f".repeat(64) },
        clock,
      ),
    "CONFLICT",
  );
  for (const task of [notLate, pending, reviewing]) {
    await unchangedAfterRejection(
      task,
      () =>
        splitMyDayTask(
          database,
          actors.owner,
          task.id,
          splitInput(task),
          clock,
        ),
      "CONFLICT",
    );
  }
  await unchangedAfterRejection(
    archived,
    () =>
      splitMyDayTask(
        database,
        actors.owner,
        archived.id,
        splitInput(archived),
        clock,
      ),
    "INVALID_INPUT",
  );
  expect(
    await database.task.count({ where: { ownerId: actors.owner.id } }),
  ).toBe(5);
});

test("a shared split by management keeps the original owner and uses the existing assignment notice", async () => {
  const source = await fixtureTask({ dueDate: overdueDate });
  const followUpDate = "2026-10-25";
  const sourceAfter = await database.$transaction((transaction) =>
    applyTaskSplit(
      transaction,
      actors.manager,
      source,
      { title: "Send one note", dueDate: followUpDate },
      instant,
    ),
  );
  expect(sourceAfter.status).toBe("DROPPED");
  const followUp = await database.task.findFirstOrThrow({
    where: { creatorId: actors.manager.id, ownerId: source.ownerId },
  });
  expect(followUp).toMatchObject({
    requesterId: source.requesterId,
    ownerId: source.ownerId,
    acceptance: "ACCEPTED",
    dueDate: calendarDateToStorage(followUpDate),
  });
  await expect(
    database.notification.findMany({ where: { taskId: followUp.id } }),
  ).resolves.toEqual([
    expect.objectContaining({
      type: "DIRECT_ASSIGNED",
      userId: source.ownerId,
    }),
  ]);
});

test("management cannot create follow-up work for an inactive owner", async () => {
  const source = await fixtureTask({ dueDate: overdueDate });
  await database.user.update({
    where: { id: source.ownerId },
    data: { active: false },
  });
  await unchangedAfterRejection(
    source,
    () =>
      database.$transaction((transaction) =>
        applyTaskSplit(
          transaction,
          actors.manager,
          source,
          splitInput(source),
          instant,
        ),
      ),
    "INVALID_INPUT",
  );
  expect(
    await database.task.count({ where: { ownerId: source.ownerId } }),
  ).toBe(1);
});
