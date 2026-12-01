import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Task } from "../../src/generated/prisma/client";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  weeklyReviewDecisionSchema,
  type WeeklyReviewDecision,
} from "../../src/lib/weekly-review-decision";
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
  weeklyReviewTaskRevision,
} from "../../src/server/services/weekly-review-decision";
import {
  before,
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("weekly-review-decision");
const { database, fixtureTask, activity, unchangedAfterRejection } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

function command(task: Task, action: Record<string, unknown>) {
  return weeklyReviewDecisionSchema.parse({
    taskId: task.id,
    decisionId: randomUUID(),
    revision: weeklyReviewTaskRevision(task),
    ...action,
  });
}

function submit(
  actor: Pick<TaskActors["owner"], "id">,
  decision: WeeklyReviewDecision,
  options: { eligible?: boolean; weekStart?: string; rollback?: boolean } = {},
) {
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const task = await visibleTask(transaction, current, decision.taskId);
    const result = await applyWeeklyReviewDecision(
      transaction,
      current,
      task,
      decision,
      {
        weekStart: options.weekStart ?? "2026-10-25",
        now: clock.now(),
        eligible: options.eligible ?? true,
      },
    );
    if (options.rollback) throw new TaskError("UNAVAILABLE");
    return result;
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
  await expect(
    submit(actors.owner, decision, { eligible: false }),
  ).resolves.toEqual(updated);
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
    submit(
      actors.owner,
      weeklyReviewDecisionSchema.parse({
        ...decision,
        reason: "A different reason",
      }),
    ),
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

test("a receipt is bound to its original task and cannot reveal work made private", async () => {
  const task = await fixtureTask({ creatorId: actors.owner.id });
  const original = command(task, { action: "NEW_DATE", dueDate: "2026-11-01" });
  await submit(actors.owner, original);
  const otherTask = await fixtureTask();
  const reused = {
    ...original,
    taskId: otherTask.id,
    revision: weeklyReviewTaskRevision(otherTask),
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
  await unchangedAfterRejection(
    task,
    () => submit(actors.owner, decision, { eligible: false }),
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
