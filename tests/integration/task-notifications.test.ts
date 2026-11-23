import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { notify } from "../../src/server/notify";
import { applyInboxAction } from "../../src/server/services/inbox-actions";
import { addTaskComment } from "../../src/server/services/task-detail";
import {
  changeTaskBlock,
  changeTaskStatus,
} from "../../src/server/services/task-lifecycle";
import { createTask, updateTask } from "../../src/server/services/tasks";
import {
  before,
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("notification-events");
const { database, fixtureTask, fixtureProject } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

function notices(taskId: string) {
  return database.notification.findMany({
    where: { taskId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      type: true,
      userId: true,
      actorId: true,
      data: true,
      dedupeKey: true,
      createdAt: true,
      readAt: true,
    },
  });
}

test("delivers direct assignments and verbal receipts to the right people, and skips self", async () => {
  const assigned = await createTask(
    database,
    actors.manager,
    {
      title: "Direct assignment",
      assignDirectly: true,
      ownerId: actors.owner.id,
      dueDate: "2026-10-29",
    },
    clock,
  );
  const handover = { ownerId: actors.outsider.id };
  await updateTask(database, actors.manager, assigned.id, handover, clock);
  await updateTask(database, actors.manager, assigned.id, handover, clock);
  await updateTask(
    database,
    actors.manager,
    assigned.id,
    { ownerId: actors.manager.id },
    clock,
  );
  expect(await notices(assigned.id)).toEqual([
    expect.objectContaining({
      type: "DIRECT_ASSIGNED",
      actorId: actors.manager.id,
      userId: actors.owner.id,
      data: {},
      createdAt: instant,
    }),
    expect.objectContaining({
      type: "DIRECT_ASSIGNED",
      actorId: actors.manager.id,
      userId: actors.outsider.id,
      data: {},
    }),
  ]);

  const receipt = await createTask(
    database,
    actors.owner,
    { title: "Verbal request", requesterId: actors.executive.id },
    clock,
  );
  expect(await notices(receipt.id)).toEqual([
    expect.objectContaining({
      type: "VERBAL_REQUEST_RECEIPT",
      actorId: actors.owner.id,
      userId: actors.executive.id,
      data: { dueDate: "2026-10-29" },
    }),
  ]);
  const self = await createTask(
    database,
    actors.owner,
    { title: "My work" },
    clock,
  );
  expect(await notices(self.id)).toEqual([]);
});

test("records the answer and new recipient for each Inbox assignment, even when a recipient returns", async () => {
  const task = await createTask(
    database,
    actors.requester,
    { title: "Pending request", ownerId: actors.owner.id },
    clock,
  );
  await applyInboxAction(
    database,
    actors.owner,
    task.id,
    { action: "ASK", body: "What is the audience?" },
    clock,
  );
  const ask = await database.comment.findFirstOrThrow({
    where: { taskId: task.id, authorId: actors.owner.id },
    select: { id: true },
  });
  await applyInboxAction(
    database,
    actors.requester,
    task.id,
    { action: "REPLY", body: "The pilot team" },
    clock,
  );
  await applyInboxAction(
    database,
    actors.owner,
    task.id,
    { action: "DECLINE", reason: "OTHER", note: "Private to the request" },
    clock,
  );
  await applyInboxAction(
    database,
    actors.requester,
    task.id,
    { action: "REASSIGN", ownerId: actors.outsider.id },
    clock,
  );
  await applyInboxAction(
    database,
    actors.outsider,
    task.id,
    { action: "DECLINE", reason: "NO_CAPACITY" },
    clock,
  );
  await applyInboxAction(
    database,
    actors.requester,
    task.id,
    { action: "REASSIGN", ownerId: actors.owner.id },
    clock,
  );
  const accept = { action: "ACCEPT", dueDate: "2026-10-30" };
  await applyInboxAction(database, actors.owner, task.id, accept, clock);
  await expect(
    applyInboxAction(database, actors.owner, task.id, accept, clock),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await notices(task.id)).toMatchObject([
    {
      type: "REQUEST_RECEIVED",
      userId: actors.owner.id,
      data: { requestCycle: 0 },
    },
    {
      type: "REQUEST_ANSWERED",
      userId: actors.requester.id,
      data: { action: "ASK", requestCycle: 0, commentId: ask.id },
    },
    {
      type: "REQUEST_ANSWERED",
      userId: actors.requester.id,
      data: { action: "DECLINE", requestCycle: 0, declineReason: "OTHER" },
    },
    {
      type: "REQUEST_RECEIVED",
      userId: actors.outsider.id,
      data: { requestCycle: 1 },
    },
    {
      type: "REQUEST_ANSWERED",
      userId: actors.requester.id,
      data: {
        action: "DECLINE",
        requestCycle: 1,
        declineReason: "NO_CAPACITY",
      },
    },
    {
      type: "REQUEST_RECEIVED",
      userId: actors.owner.id,
      data: { requestCycle: 2 },
    },
    {
      type: "REQUEST_ANSWERED",
      userId: actors.requester.id,
      data: { action: "ACCEPT", requestCycle: 2, dueDate: "2026-10-30" },
    },
  ]);
  const delivered = await notices(task.id);
  expect(delivered.some(({ actorId, userId }) => actorId === userId)).toBe(
    false,
  );
  expect(JSON.stringify(delivered.map(({ data }) => data))).not.toContain(
    "Private to the request",
  );
});

test("merge tells the requester once on the original request without copying either task's text", async () => {
  const source = await fixtureTask({ acceptance: "PENDING", dueDate: null });
  const target = await fixtureTask({ ownerId: actors.outsider.id });
  await applyInboxAction(
    database,
    actors.owner,
    source.id,
    { action: "MERGE", targetId: target.id },
    clock,
  );
  expect(await notices(source.id)).toEqual([
    expect.objectContaining({
      type: "REQUEST_ANSWERED",
      userId: actors.requester.id,
      actorId: actors.owner.id,
      data: { action: "MERGE", requestCycle: 0 },
    }),
  ]);
  expect(await notices(target.id)).toEqual([]);
  expect(
    await database.taskHelper.findUnique({
      where: {
        taskId_userId: { taskId: target.id, userId: actors.requester.id },
      },
    }),
  ).not.toBeNull();
});

test("unblock follows the exact original recipients and reauthorizes in the same clock instant", async () => {
  const project = await fixtureProject("ACTIVE");
  await database.project.update({
    where: { id: project.id },
    data: { ownerId: actors.manager.id },
  });
  const task = await fixtureTask({ projectId: project.id });
  await changeTaskBlock(
    database,
    actors.owner,
    task.id,
    {
      action: "BLOCK",
      reason: "Original blocker text",
      mentionIds: [actors.manager.id, actors.owner.id, actors.outsider.id],
    },
    clock,
  );
  await database.project.update({
    where: { id: project.id },
    data: { ownerId: actors.executive.id },
  });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  await changeTaskBlock(
    database,
    actors.requester,
    task.id,
    { action: "UNBLOCK" },
    clock,
  );
  await changeTaskBlock(
    database,
    actors.owner,
    task.id,
    {
      action: "BLOCK",
      reason: "Later blocker text",
      mentionIds: [actors.reviewer.id],
    },
    clock,
  );
  await changeTaskStatus(
    database,
    actors.owner,
    task.id,
    { action: "COMPLETE" },
    clock,
  );
  const notifications = await notices(task.id);
  const blockRecipients = (type: "BLOCKED" | "UNBLOCKED", cycle: number) =>
    notifications
      .filter(
        (notice) =>
          notice.type === type &&
          JSON.stringify(notice.data) === JSON.stringify({ blockCycle: cycle }),
      )
      .map(({ userId }) => userId)
      .sort();
  expect(blockRecipients("BLOCKED", 1)).toEqual(
    [actors.manager.id, actors.outsider.id, actors.requester.id].sort(),
  );
  expect(blockRecipients("UNBLOCKED", 1)).toEqual([actors.manager.id]);
  expect(blockRecipients("BLOCKED", 2)).toEqual(
    [actors.executive.id, actors.reviewer.id, actors.requester.id].sort(),
  );
  expect(blockRecipients("UNBLOCKED", 2)).toEqual(
    blockRecipients("BLOCKED", 2),
  );
  expect(notifications).toContainEqual(
    expect.objectContaining({
      type: "TASK_DONE",
      userId: actors.requester.id,
      data: {},
    }),
  );
});

test("review requests, returns, approvals and re-opened completion remain distinct events", async () => {
  const task = await fixtureTask({ status: "IN_PROGRESS", startedAt: before });
  const review = { action: "SEND_FOR_REVIEW", reviewerId: actors.reviewer.id };
  await changeTaskStatus(database, actors.owner, task.id, review, clock);
  await changeTaskStatus(
    database,
    actors.reviewer,
    task.id,
    { action: "RETURN", comment: "Details stay on Task Detail" },
    clock,
  );
  const feedback = await database.comment.findFirstOrThrow({
    where: { taskId: task.id, authorId: actors.reviewer.id },
    select: { id: true },
  });
  await changeTaskStatus(database, actors.owner, task.id, review, clock);
  await changeTaskStatus(
    database,
    actors.reviewer,
    task.id,
    { action: "APPROVE" },
    clock,
  );
  await changeTaskStatus(
    database,
    actors.owner,
    task.id,
    { action: "REOPEN" },
    clock,
  );
  await changeTaskStatus(
    database,
    actors.owner,
    task.id,
    { action: "COMPLETE" },
    clock,
  );
  const delivered = await notices(task.id);
  expect(delivered).toHaveLength(6);
  expect(delivered).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "REVIEW_REQUESTED",
        userId: actors.reviewer.id,
        data: {},
      }),
      expect.objectContaining({
        type: "REVIEW_RESULT",
        userId: actors.owner.id,
        data: { action: "RETURN", commentId: feedback.id },
      }),
      expect.objectContaining({
        type: "REVIEW_RESULT",
        userId: actors.owner.id,
        data: { action: "APPROVE" },
      }),
    ]),
  );
  expect(
    delivered.filter(({ type }) => type === "REVIEW_REQUESTED"),
  ).toHaveLength(2);
  expect(
    delivered
      .filter(({ type }) => type === "TASK_DONE")
      .map(({ userId }) => userId),
  ).toEqual([actors.requester.id, actors.requester.id]);
  expect(new Set(delivered.map(({ dedupeKey }) => dedupeKey)).size).toBe(
    delivered.length,
  );
});

test("comment watchers get one specific notice and personal tasks get no outside notices", async () => {
  const task = await fixtureTask();
  await database.taskHelper.createMany({
    data: [
      { taskId: task.id, userId: actors.manager.id },
      { taskId: task.id, userId: actors.requester.id },
      { taskId: task.id, userId: actors.outsider.id },
    ],
  });
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  const comment = await addTaskComment(
    database,
    actors.owner,
    task.id,
    {
      body: "Task discussion",
      mentionIds: [
        actors.owner.id,
        actors.manager.id,
        actors.manager.id,
        actors.reviewer.id,
      ],
    },
    clock,
  );
  const delivered = await notices(task.id);
  expect(delivered).toHaveLength(3);
  expect(delivered).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "COMMENT", userId: actors.requester.id }),
      ...[actors.manager.id, actors.reviewer.id].map((userId) =>
        expect.objectContaining({
          type: "MENTIONED",
          userId,
          dedupeKey: `mention:${comment.comment.id}:${userId}`,
        }),
      ),
    ]),
  );
  for (const notice of delivered)
    expect(notice.data).toEqual({ commentId: comment.comment.id });

  const personal = await createTask(
    database,
    actors.owner,
    {
      title: "Personal work",
      isPrivate: true,
      requesterId: actors.executive.id,
    },
    clock,
  );
  await addTaskComment(
    database,
    actors.owner,
    personal.id,
    { body: "Personal note" },
    clock,
  );
  await changeTaskBlock(
    database,
    actors.owner,
    personal.id,
    { action: "BLOCK", reason: "Personal blocker" },
    clock,
  );
  await changeTaskStatus(
    database,
    actors.owner,
    personal.id,
    { action: "COMPLETE" },
    clock,
  );
  expect(await notices(personal.id)).toEqual([]);
});

test("a delivery retry keeps the original row and read state", async () => {
  const task = await fixtureTask({ acceptance: "PENDING" });
  const deliver = (now: Date) =>
    database.$transaction((transaction) =>
      notify(transaction, actors.requester, task, now, {
        type: "REQUEST_RECEIVED",
        requestCycle: 0,
      }),
    );
  await deliver(before);
  const [row] = await notices(task.id);
  if (!row) throw new Error("Expected initial notification");
  await database.notification.update({
    where: { dedupeKey: row.dedupeKey },
    data: { readAt: instant },
  });
  await Promise.all([deliver(instant), deliver(instant)]);
  expect(await notices(task.id)).toEqual([{ ...row, readAt: instant }]);
});

test("a failed notification write rolls back the task change and its audit", async () => {
  const task = await fixtureTask();
  const failingDatabase = fixtures.wrappedTransactions((transaction) => {
    transaction.notification.createMany = () => {
      throw new Error("Fixture delivery failure");
    };
    return transaction;
  });
  await fixtures.unchangedAfterRejection(
    task,
    () =>
      changeTaskBlock(
        failingDatabase,
        actors.owner,
        task.id,
        { action: "BLOCK", reason: "Fixture blocker" },
        clock,
      ),
    "UNAVAILABLE",
  );
  expect(await notices(task.id)).toEqual([]);
});
