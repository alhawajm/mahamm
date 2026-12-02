import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma, Task } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  weeklyReviewMutationSchema,
  type WeeklyReviewDecision,
} from "../../src/lib/weekly-review-decision";
import { taskDecisionRevision } from "../../src/server/services/task-decisions";
import { getTaskDetail } from "../../src/server/services/task-detail";
import {
  taskActor,
  TaskError,
  taskTransaction,
  visibleTask,
} from "../../src/server/services/task-transaction";
import { updateTask } from "../../src/server/services/tasks";
import {
  applyWeeklyReviewDecision,
  submitWeeklyReviewMutation,
} from "../../src/server/services/weekly-review-decision";
import {
  before,
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("weekly-review-decision");
const { database, activity, unchangedAfterRejection } = fixtures;
const weekStart = "2026-10-25";
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.weeklyReview.deleteMany({
    where: { facilitatorId: { in: Object.values(actors).map(({ id }) => id) } },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

function fixtureTask(overrides: Partial<Prisma.TaskUncheckedCreateInput> = {}) {
  return fixtures.fixtureTask({ rolloverCount: 1, ...overrides });
}

function command(task: Task, action: Record<string, unknown>) {
  const decision = weeklyReviewMutationSchema.parse({
    weekStart,
    taskId: task.id,
    decisionId: randomUUID(),
    revision: taskDecisionRevision(task),
    ...action,
  });
  if (decision.action === "FINISH")
    throw new Error("Expected a task decision.");
  return decision;
}

async function submit(
  actor: Pick<TaskActors["owner"], "id">,
  decision: WeeklyReviewDecision,
  options: { weekStart?: string; rollback?: boolean } = {},
) {
  const input = { ...decision, weekStart: options.weekStart ?? weekStart };
  if (!options.rollback) {
    await submitWeeklyReviewMutation(database, actor, input, clock);
    return database.task.findUniqueOrThrow({ where: { id: decision.taskId } });
  }
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await visibleTask(transaction, current, decision.taskId);
    await applyWeeklyReviewDecision(
      transaction,
      current,
      task,
      input,
      clock.now(),
    );
    throw new TaskError("UNAVAILABLE");
  });
}

test("a new date preserves the task's time and rollover history and records the review", async () => {
  const task = await fixtureTask({ dueTime: "13:30", rolloverCount: 4 });
  const decision = command(task, { action: "NEW_DATE", dueDate: "2026-11-01" });
  const updated = await submit(actors.owner, decision);
  expect(updated).toMatchObject({
    dueDate: calendarDateToStorage("2026-11-01"),
    dueTime: "13:30",
    rolloverCount: 4,
    updatedAt: instant,
    lastActivityAt: instant,
  });
  await expect(submit(actors.owner, decision)).resolves.toEqual(updated);
  expect(await activity(task.id)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "DUE_CHANGED" }),
      expect.objectContaining({
        type: "DECIDED_IN_REVIEW",
        actorId: actors.owner.id,
        createdAt: instant,
        data: expect.objectContaining({
          action: "NEW_DATE",
          weekStart: "2026-10-25",
        }),
      }),
    ]),
  );
  expect(await activity(task.id)).toHaveLength(2);
  const detail = await getTaskDetail(database, actors.owner, task.id, clock);
  expect(detail.timeline).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "event",
        type: "DECIDED_IN_REVIEW",
        actor: expect.objectContaining({ id: actors.owner.id }),
      }),
    ]),
  );
});

test("handover uses ordinary permissions, clears the plan, and notifies the new owner", async () => {
  const task = await fixtureTask({
    plannedDate: calendarDateToStorage("2026-10-28"),
  });
  const decision = command(task, {
    action: "HAND_OVER",
    ownerId: actors.outsider.id,
  });
  await unchangedAfterRejection(
    task,
    () => submit(actors.owner, decision),
    "FORBIDDEN",
  );
  await expect(submit(actors.manager, decision)).resolves.toMatchObject({
    ownerId: actors.outsider.id,
    plannedDate: null,
  });
  expect((await activity(task.id)).map(({ type }) => type).sort()).toEqual([
    "DECIDED_IN_REVIEW",
    "OWNER_CHANGED",
  ]);
  expect(
    await database.notification.findMany({ where: { taskId: task.id } }),
  ).toEqual([
    expect.objectContaining({
      type: "DIRECT_ASSIGNED",
      userId: actors.outsider.id,
      actorId: actors.manager.id,
    }),
  ]);
});

test("concurrent Drop retries close once and replay safely after closure", async () => {
  const task = await fixtureTask();
  const decision = command(task, {
    action: "DROP",
    reason: "Superseded by another task",
  });
  const outcomes = await Promise.all([
    submit(actors.owner, decision),
    submit(actors.owner, decision),
  ]);
  for (const updated of outcomes)
    expect(updated).toMatchObject({
      status: "DROPPED",
      dropReason: "Superseded by another task",
      droppedAt: instant,
    });
  expect(
    (await activity(task.id)).filter(
      ({ type }) => type === "DECIDED_IN_REVIEW",
    ),
  ).toHaveLength(1);
  await expect(
    submit(actors.owner, {
      ...decision,
      action: "DROP",
      reason: "A different reason",
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await database.task.delete({ where: { id: task.id } });
  await expect(submit(actors.owner, decision)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  expect(
    (await activity(task.id)).filter(
      ({ type }) => type === "DECIDED_IN_REVIEW",
    ),
  ).toHaveLength(1);
});

test("Split requires an overdue deadline and creates one follow-up on concurrent Review retries", async () => {
  const source = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-28"),
    dueTime: "09:59",
    status: "IN_PROGRESS",
  });
  const rolledOnly = await fixtureTask({
    dueDate: calendarDateToStorage("2026-10-28"),
    dueTime: "10:00",
  });
  const input = {
    action: "SPLIT",
    title: "Draft the workshop outline",
    dueDate: "2026-11-01",
  };
  await unchangedAfterRejection(
    rolledOnly,
    () => submit(actors.owner, command(rolledOnly, input)),
    "CONFLICT",
  );
  const decision = command(source, input);
  await unchangedAfterRejection(
    source,
    () => submit(actors.outsider, decision),
    "FORBIDDEN",
  );
  await unchangedAfterRejection(
    source,
    () => submit(actors.owner, decision, { rollback: true }),
    "UNAVAILABLE",
  );
  await expect(
    database.task.count({
      where: { creatorId: actors.owner.id, title: input.title },
    }),
  ).resolves.toBe(0);

  const outcomes = await Promise.all([
    submit(actors.owner, decision),
    submit(actors.owner, decision),
  ]);
  for (const original of outcomes)
    expect(original).toMatchObject({ status: "DROPPED", droppedAt: instant });
  const followUps = await database.task.findMany({
    where: { creatorId: actors.owner.id, title: input.title },
  });
  expect(followUps).toEqual([
    expect.objectContaining({
      ownerId: source.ownerId,
      requesterId: source.requesterId,
      dueDate: calendarDateToStorage(input.dueDate),
      status: "TODO",
      acceptance: "ACCEPTED",
    }),
  ]);
  expect(await activity(source.id)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "SPLIT_INTO",
        data: { followUpTaskId: followUps[0]?.id },
      }),
      expect.objectContaining({
        type: "DECIDED_IN_REVIEW",
        data: {
          action: "SPLIT",
          weekStart,
          requestHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        },
      }),
    ]),
  );
  expect((await activity(source.id)).map(({ type }) => type).sort()).toEqual([
    "DECIDED_IN_REVIEW",
    "DROPPED",
    "SPLIT_INTO",
  ]);
  const changedTitle = command(source, {
    ...input,
    title: "Different follow-up",
  });
  await expect(
    submit(actors.owner, {
      ...changedTitle,
      decisionId: decision.decisionId,
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
});

test("a receipt is bound to its original task and cannot reveal work made private", async () => {
  const task = await fixtureTask({ creatorId: actors.owner.id });
  const original = command(task, { action: "NEW_DATE", dueDate: "2026-11-01" });
  await submit(actors.owner, original);
  const otherTask = await fixtureTask();
  const reused = {
    ...original,
    taskId: otherTask.id,
    revision: taskDecisionRevision(otherTask),
  };
  await unchangedAfterRejection(
    otherTask,
    () => submit(actors.owner, reused),
    "CONFLICT",
  );
  const privateTask = await updateTask(
    database,
    actors.owner,
    task.id,
    { isPrivate: true },
    clock,
  );
  await unchangedAfterRejection(
    privateTask,
    () => submit(actors.owner, original),
    "NOT_FOUND",
  );
});

test("a stale snapshot, wrong week or ineligible task cannot mutate a record", async () => {
  const task = await fixtureTask();
  const decision = command(task, { action: "NEW_DATE", dueDate: "2026-11-02" });
  const ineligible = await fixtureTask({ rolloverCount: 0 });
  await unchangedAfterRejection(
    ineligible,
    () =>
      submit(
        actors.owner,
        command(ineligible, { action: "DROP", reason: "Already covered" }),
      ),
    "CONFLICT",
  );
  await unchangedAfterRejection(
    task,
    () => submit(actors.owner, decision, { weekStart: "2026-10-18" }),
    "CONFLICT",
  );
  const revised = await database.task.update({
    where: { id: task.id },
    data: { dueDate: calendarDateToStorage("2026-10-28"), updatedAt: before },
  });
  await unchangedAfterRejection(
    revised,
    () => submit(actors.owner, decision),
    "CONFLICT",
  );
});

test("an overdue task with no rollover remains safe to retry after its date changes", async () => {
  const task = await fixtureTask({
    rolloverCount: 0,
    dueDate: calendarDateToStorage("2026-10-28"),
    dueTime: "09:59",
  });
  const decision = command(task, { action: "NEW_DATE", dueDate: "2026-11-01" });
  await submit(actors.owner, decision);
  await expect(submit(actors.owner, decision)).resolves.toMatchObject({
    dueDate: calendarDateToStorage("2026-11-01"),
    rolloverCount: 0,
  });
  expect((await activity(task.id)).map(({ type }) => type).sort()).toEqual([
    "DECIDED_IN_REVIEW",
    "DUE_CHANGED",
  ]);
});

test("review actions require a shared, accepted task and the review's existing permission", async () => {
  const task = await fixtureTask();
  const decision = command(task, { action: "DROP", reason: "Already covered" });
  await unchangedAfterRejection(
    task,
    () => submit(actors.requester, decision),
    "FORBIDDEN",
  );
  const privateTask = await fixtureTask({
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
  });
  await unchangedAfterRejection(
    privateTask,
    () =>
      submit(
        actors.owner,
        command(privateTask, { action: "DROP", reason: "Already covered" }),
      ),
    "NOT_FOUND",
  );
  const pending = await fixtureTask({ acceptance: "PENDING" });
  await unchangedAfterRejection(
    pending,
    () =>
      submit(
        actors.owner,
        command(pending, { action: "DROP", reason: "Already covered" }),
      ),
    "CONFLICT",
  );
});

test("a no-op creates no decision and rollback removes a mutation, its record and its notification together", async () => {
  const task = await fixtureTask();
  await expect(
    submit(
      actors.owner,
      command(task, { action: "NEW_DATE", dueDate: "2026-10-29" }),
    ),
  ).resolves.toEqual(task);
  expect(await activity(task.id)).toEqual([]);
  const decision = command(task, {
    action: "HAND_OVER",
    ownerId: actors.outsider.id,
  });
  await unchangedAfterRejection(
    task,
    () => submit(actors.manager, decision, { rollback: true }),
    "UNAVAILABLE",
  );
  expect(
    await database.notification.findMany({ where: { taskId: task.id } }),
  ).toEqual([]);
  await expect(submit(actors.manager, decision)).resolves.toMatchObject({
    ownerId: actors.outsider.id,
  });
  expect(await activity(task.id)).toHaveLength(2);
});

test("an owner can add a helper without handing over or clearing the block", async () => {
  const task = await fixtureTask({
    rolloverCount: 0,
    isBlocked: true,
    blockedReason: "Waiting for the venue to reply",
    blockedSince: before,
  });
  const decision = command(task, {
    action: "ADD_HELPER",
    helperId: actors.outsider.id,
  });
  await unchangedAfterRejection(
    task,
    () => submit(actors.requester, decision),
    "FORBIDDEN",
  );
  await expect(
    Promise.all([
      submit(actors.owner, decision),
      submit(actors.owner, decision),
    ]),
  ).resolves.toEqual(
    Array.from({ length: 2 }, () => ({
      ...task,
      lastActivityAt: instant,
      updatedAt: instant,
    })),
  );
  await expect(
    database.taskHelper.findMany({ where: { taskId: task.id } }),
  ).resolves.toEqual([{ taskId: task.id, userId: actors.outsider.id }]);
  const alreadyAdded = await database.task.findUniqueOrThrow({
    where: { id: task.id },
  });
  await submit(
    actors.owner,
    command(alreadyAdded, {
      action: "ADD_HELPER",
      helperId: actors.outsider.id,
    }),
  );
  await expect(activity(task.id)).resolves.toEqual([
    expect.objectContaining({
      type: "DECIDED_IN_REVIEW",
      data: expect.objectContaining({
        action: "ADD_HELPER",
        helperId: actors.outsider.id,
        weekStart,
      }),
    }),
  ]);
});

test("adding a helper rejects stale work and unavailable people", async () => {
  const task = await fixtureTask({ isBlocked: true, blockedReason: "Waiting" });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  for (const helperId of [actors.owner.id, actors.outsider.id]) {
    await unchangedAfterRejection(
      task,
      () =>
        submit(
          actors.manager,
          command(task, { action: "ADD_HELPER", helperId }),
        ),
      "INVALID_INPUT",
    );
  }
  const unblocked = await fixtureTask();
  await unchangedAfterRejection(
    unblocked,
    () =>
      submit(
        actors.manager,
        command(unblocked, {
          action: "ADD_HELPER",
          helperId: actors.creator.id,
        }),
      ),
    "CONFLICT",
  );
  const privateTask = await fixtureTask({
    isBlocked: true,
    isPrivate: true,
    creatorId: actors.owner.id,
  });
  await unchangedAfterRejection(
    privateTask,
    () =>
      submit(
        actors.owner,
        command(privateTask, {
          action: "ADD_HELPER",
          helperId: actors.creator.id,
        }),
      ),
    "NOT_FOUND",
  );
  await expect(
    database.taskHelper.count({
      where: { taskId: { in: [task.id, unblocked.id, privateTask.id] } },
    }),
  ).resolves.toBe(0);
});

test("management can finish the current week once, even from concurrent requests", async () => {
  const input = { action: "FINISH", weekStart } as const;
  const week = calendarDateToStorage(weekStart);
  await expect(
    submitWeeklyReviewMutation(database, actors.owner, input, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    submitWeeklyReviewMutation(
      database,
      actors.manager,
      { ...input, weekStart: "2026-10-18" },
      clock,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    database.weeklyReview.findUnique({ where: { weekStart: week } }),
  ).resolves.toBeNull();
  await Promise.all([
    submitWeeklyReviewMutation(database, actors.manager, input, clock),
    submitWeeklyReviewMutation(database, actors.executive, input, clock),
  ]);
  const review = await database.weeklyReview.findUniqueOrThrow({
    where: { weekStart: week },
  });
  expect([actors.manager.id, actors.executive.id]).toContain(
    review.facilitatorId,
  );
  expect(review).toMatchObject({ startedAt: instant, completedAt: instant });
  await submitWeeklyReviewMutation(
    database,
    actors.admin,
    input,
    fixedClock(new Date("2026-11-01T07:00:00Z")),
  );
  await expect(
    database.weeklyReview.findUnique({ where: { weekStart: week } }),
  ).resolves.toEqual(review);
});

test("finishing an already-started review preserves the start and facilitator", async () => {
  const review = await database.weeklyReview.create({
    data: {
      weekStart: calendarDateToStorage(weekStart),
      facilitatorId: actors.manager.id,
      startedAt: before,
    },
  });
  await submitWeeklyReviewMutation(
    database,
    actors.admin,
    { action: "FINISH", weekStart },
    clock,
  );
  await expect(
    database.weeklyReview.findUnique({ where: { id: review.id } }),
  ).resolves.toEqual({
    ...review,
    completedAt: instant,
  });
});
