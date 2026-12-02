import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { fixedClock } from "../../src/lib/clock";
import { taskDetailDtoSchema } from "../../src/lib/task-detail";
import {
  addTaskComment,
  changeChecklist,
  getTaskDetail,
} from "../../src/server/services/task-detail";
import {
  changeTaskBlock,
  changeTaskStatus,
} from "../../src/server/services/task-lifecycle";
import { applyInboxAction } from "../../src/server/services/inbox-actions";
import { updateTask } from "../../src/server/services/tasks";
import {
  before,
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("detail");
const { database, fixtureTask, fixtureProject, activity, wrappedTransactions } =
  fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("reads accepted task properties, ordered checklist, and safe activity from the same authorized task", async () => {
  const project = await fixtureProject("ARCHIVED");
  const task = await fixtureTask({
    projectId: project.id,
    reviewerId: actors.reviewer.id,
    helpers: { create: { userId: actors.outsider.id } },
    status: "IN_REVIEW",
    checklist: {
      create: [
        { text: "Second", done: true, sortKey: "a1" },
        { text: "First", sortKey: "a0" },
      ],
    },
  });
  await database.activity.createMany({
    data: [
      {
        taskId: task.id,
        actorId: actors.creator.id,
        createdAt: before,
        type: "CREATED",
        data: { content: "internal" },
      },
      {
        taskId: task.id,
        actorId: actors.creator.id,
        createdAt: before,
        type: "DUE_CHANGED",
        data: { to: "2026-10-29", unsafe: "internal" },
      },
      {
        taskId: task.id,
        actorId: actors.creator.id,
        createdAt: before,
        type: "UNRECOGNIZED",
        data: { body: "internal" },
      },
    ],
  });
  await addTaskComment(
    database,
    actors.outsider,
    task.id,
    { body: "**A comment**" },
    clock,
  );
  await changeTaskStatus(
    database,
    actors.reviewer,
    task.id,
    { action: "APPROVE" },
    clock,
  );
  const detail = taskDetailDtoSchema.parse(
    await getTaskDetail(database, actors.outsider, task.id, clock),
  );
  expect(detail).toMatchObject({
    actor: { id: actors.outsider.id },
    task: { id: task.id, status: "DONE" },
    owner: { id: actors.owner.id },
    creator: { id: actors.creator.id },
    requester: { id: actors.requester.id },
    reviewer: { id: actors.reviewer.id },
    helpers: [{ id: actors.outsider.id }],
    closedBy: { id: actors.reviewer.id },
    project: { id: project.id, status: "ARCHIVED" },
    today: "2026-10-28",
    now: instant.toISOString(),
    permissions: {
      edit: false,
      comment: true,
      transition: false,
      review: false,
      privacy: false,
      delete: false,
      changeOwner: false,
    },
    checklist: [
      { text: "First", done: false },
      { text: "Second", done: true },
    ],
  });
  expect(detail.projects.some(({ id }) => id === project.id)).toBe(false);
  expect(detail.timeline).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "comment",
        body: "**A comment**",
        author: expect.objectContaining({ id: actors.outsider.id }),
      }),
      expect.objectContaining({
        kind: "event",
        type: "CREATED",
        createdAt: before.toISOString(),
      }),
      expect.objectContaining({
        kind: "event",
        type: "DUE_CHANGED",
        dueDate: "2026-10-29",
      }),
      expect.objectContaining({
        kind: "event",
        type: "STATUS_CHANGED",
        status: "DONE",
        createdAt: instant.toISOString(),
      }),
    ]),
  );
  expect(detail.timeline.map(({ createdAt }) => createdAt)).toEqual(
    detail.timeline.map(({ createdAt }) => createdAt).sort(),
  );
  expect(JSON.stringify(detail)).not.toMatch(
    /UNRECOGNIZED|internal|searchText|microsoftOid|sortKey|COMMENTED/,
  );
});

test("private and unaccepted task IDs remain opaque and Inbox clarifications stay off the accepted timeline", async () => {
  const privateTask = await fixtureTask({
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
  });
  const pending = await fixtureTask({ acceptance: "PENDING" });
  const declined = await fixtureTask({ acceptance: "DECLINED" });
  for (const [actor, id] of [
    [actors.admin, privateTask.id],
    [actors.outsider, privateTask.id],
    [actors.owner, pending.id],
    [actors.owner, declined.id],
    [actors.owner, "missing"],
  ] as const) {
    await expect(
      getTaskDetail(database, actor, id, clock),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      changeChecklist(
        database,
        actor,
        id,
        { action: "ADD", text: "test" },
        clock,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      addTaskComment(database, actor, id, { body: "test" }, clock),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  }
  expect(
    (await getTaskDetail(database, actors.owner, privateTask.id, clock)).task
      .isPrivate,
  ).toBe(true);
  await applyInboxAction(
    database,
    actors.owner,
    pending.id,
    { action: "ASK", body: "private request clarification" },
    clock,
  );
  await applyInboxAction(
    database,
    actors.requester,
    pending.id,
    { action: "REPLY", body: "private request reply" },
    clock,
  );
  await applyInboxAction(
    database,
    actors.owner,
    pending.id,
    { action: "ACCEPT", dueDate: "2026-10-29" },
    clock,
  );
  const detail = await getTaskDetail(
    database,
    actors.outsider,
    pending.id,
    clock,
  );
  expect(detail.timeline.some(({ kind }) => kind === "comment")).toBe(false);
  expect(detail.timeline).toContainEqual(
    expect.objectContaining({ type: "ACCEPTED" }),
  );
});

test("links a split follow-up only while the detail viewer can still open it", async () => {
  const original = await fixtureTask({ status: "DROPPED" });
  const followUp = await fixtureTask({
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
  });
  await database.activity.create({
    data: {
      taskId: original.id,
      actorId: actors.owner.id,
      type: "SPLIT_INTO",
      data: { followUpTaskId: followUp.id },
      createdAt: before,
    },
  });
  async function splitEvent(actor: TaskActors["owner"]) {
    const detail = taskDetailDtoSchema.parse(
      await getTaskDetail(database, actor, original.id, clock),
    );
    return detail.timeline.find(
      (entry) => entry.kind === "event" && entry.type === "SPLIT_INTO",
    );
  }
  await expect(splitEvent(actors.outsider)).resolves.toMatchObject({
    followUpTaskId: followUp.id,
  });
  const legacy = await getTaskDetail(
    database,
    actors.outsider,
    original.id,
    clock,
    false,
  );
  expect(legacy.timeline).not.toContainEqual(
    expect.objectContaining({ type: "SPLIT_INTO" }),
  );
  await updateTask(
    database,
    actors.owner,
    followUp.id,
    { isPrivate: true },
    clock,
  );
  await expect(splitEvent(actors.owner)).resolves.toMatchObject({
    followUpTaskId: followUp.id,
  });
  for (const actor of [actors.outsider, actors.admin]) {
    const event = await splitEvent(actor);
    expect(event).toMatchObject({ type: "SPLIT_INTO" });
    expect(event).not.toHaveProperty("followUpTaskId");
  }
});

test("creator-window capability matches early, boundary, other actor, and invalid time behavior", async () => {
  const fresh = await fixtureTask({ createdAt: instant });
  for (const [actor, time, expected] of [
    [actors.creator, instant, true],
    [actors.creator, new Date(instant.getTime() + 599_999), true],
    [actors.creator, new Date(instant.getTime() + 600_000), false],
    [actors.creator, before, false],
    [actors.admin, instant, false],
  ] as const) {
    expect(
      (await getTaskDetail(database, actor, fresh.id, fixedClock(time)))
        .permissions.delete,
    ).toBe(expected);
  }
});

test("checklist adds to legacy order, records exact set/reorder, and rejects stale or cross-task writes", async () => {
  const task = await fixtureTask({
    checklist: {
      create: [
        { text: "First", sortKey: "a0" },
        { text: "Second", sortKey: "a1" },
      ],
    },
  });
  const other = await fixtureTask({
    checklist: { create: { text: "Other", sortKey: "a0" } },
  });
  const foreign = (await getTaskDetail(database, actors.owner, other.id, clock))
    .checklist[0].id;
  const edit = (input: unknown, actor = actors.owner) =>
    changeChecklist(database, actor, task.id, input, clock);
  await expect(
    edit({ action: "ADD", text: "Forbidden" }, actors.outsider),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  const added = await edit({ action: "ADD", text: "  Third  " });
  expect(added.lastActivityAt).toBe(instant.toISOString());
  expect(added.checklist.map(({ text }) => text)).toEqual([
    "First",
    "Second",
    "Third",
  ]);
  const ids = added.checklist.map(({ id }) => id);
  await expect(
    edit({ action: "REORDER", itemIds: ids.slice(0, 2) }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    edit({ action: "TOGGLE", itemId: foreign, done: true }),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  const reordered = await edit(
    { action: "REORDER", itemIds: [...ids].reverse() },
    actors.requester,
  );
  expect(reordered.checklist.map(({ id }) => id)).toEqual([...ids].reverse());
  const toggled = await edit({ action: "TOGGLE", itemId: ids[1], done: true });
  await edit({ action: "TOGGLE", itemId: ids[1], done: true });
  expect(toggled.checklist.find(({ id }) => id === ids[1])?.done).toBe(true);
  expect(
    (await getTaskDetail(database, actors.owner, task.id, clock)).checklist,
  ).toEqual(toggled.checklist);
  expect((await activity(task.id)).map(({ type }) => type)).toEqual(
    Array(3).fill("CHECKLIST_CHANGED"),
  );
  expect(JSON.stringify(await activity(task.id))).not.toContain("Third");
});

test("a visible shared commenter creates one notification per deduplicated explicit mention and never self", async () => {
  const task = await fixtureTask();
  const body = "  **Work** @Mention plus a plain @Unselected  ";
  const result = await addTaskComment(
    database,
    actors.outsider,
    task.id,
    {
      body,
      mentionIds: [
        actors.outsider.id,
        actors.owner.id,
        actors.owner.id,
        actors.manager.id,
      ],
    },
    clock,
  );
  expect(result).toMatchObject({
    comment: { kind: "comment", body, author: { id: actors.outsider.id } },
    lastActivityAt: instant.toISOString(),
  });
  const notifications = await database.notification.findMany({
    where: { taskId: task.id },
    orderBy: { userId: "asc" },
  });
  expect(notifications.map(({ userId }) => userId)).toEqual(
    [actors.manager.id, actors.owner.id, actors.requester.id].sort(),
  );
  for (const notification of notifications)
    expect(notification).toMatchObject({
      type:
        notification.userId === actors.requester.id ? "COMMENT" : "MENTIONED",
      data: { commentId: result.comment.id },
      actorId: actors.outsider.id,
      createdAt: instant,
    });
  for (const { dedupeKey, userId } of notifications.filter(
    ({ type }) => type === "MENTIONED",
  ))
    expect(dedupeKey).toBe(`mention:${result.comment.id}:${userId}`);
  expect(await activity(task.id)).toEqual([
    expect.objectContaining({
      type: "COMMENTED",
      data: { commentId: result.comment.id },
    }),
  ]);
  expect(
    (await database.task.findUnique({ where: { id: task.id } }))
      ?.lastActivityAt,
  ).toEqual(instant);
});

test("rejects inactive or private outsider selected mentions before writing comments or blocked history", async () => {
  await database.user.update({
    where: { id: actors.reviewer.id },
    data: { active: false },
  });
  const shared = await fixtureTask();
  const privateTask = await fixtureTask({
    isPrivate: true,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
  });
  for (const [task, recipient] of [
    [shared, actors.reviewer],
    [privateTask, actors.admin],
  ] as const) {
    await fixtures.unchangedAfterRejection(
      task,
      () =>
        addTaskComment(
          database,
          actors.owner,
          task.id,
          { body: "@Private", mentionIds: [recipient.id] },
          clock,
        ),
      "INVALID_INPUT",
    );
    await fixtures.unchangedAfterRejection(
      task,
      () =>
        changeTaskBlock(
          database,
          actors.owner,
          task.id,
          { action: "BLOCK", reason: "@Private", mentionIds: [recipient.id] },
          clock,
        ),
      "INVALID_INPUT",
    );
  }
  await addTaskComment(
    database,
    actors.owner,
    privateTask.id,
    { body: "Personal note", mentionIds: [actors.owner.id] },
    clock,
  );
  await changeTaskBlock(
    database,
    actors.owner,
    shared.id,
    {
      action: "BLOCK",
      reason: "Waiting on @Requester",
      mentionIds: [actors.owner.id, actors.requester.id, actors.requester.id],
    },
    clock,
  );
  expect(
    await database.notification.findMany({
      where: { taskId: { in: [privateTask.id, shared.id] } },
      select: { taskId: true, userId: true, type: true },
    }),
  ).toEqual([
    { taskId: shared.id, userId: actors.requester.id, type: "BLOCKED" },
  ]);
  expect(await database.comment.count({ where: { taskId: shared.id } })).toBe(
    0,
  );
  expect(await activity(shared.id)).toEqual([
    expect.objectContaining({
      type: "BLOCKED",
      data: {
        reason: "Waiting on @Requester",
        mentionIds: [actors.requester.id],
      },
    }),
  ]);
});

test("notification or audit failure rolls back associated comments, checklist and task activity", async () => {
  const task = await fixtureTask();
  const failNotification = wrappedTransactions((transaction) => {
    transaction.notification.createMany = () => {
      throw new Error("fixture notification rollback");
    };
    return transaction;
  });
  const failAudit = wrappedTransactions((transaction) => {
    transaction.activity.createMany = () => {
      throw new Error("fixture checklist rollback");
    };
    return transaction;
  });
  await fixtures.unchangedAfterRejection(
    task,
    () =>
      addTaskComment(
        failNotification,
        actors.owner,
        task.id,
        { body: "Mention", mentionIds: [actors.creator.id] },
        clock,
      ),
    "UNAVAILABLE",
  );
  await fixtures.unchangedAfterRejection(
    task,
    () =>
      changeChecklist(
        failAudit,
        actors.owner,
        task.id,
        { action: "ADD", text: "Checklist" },
        clock,
      ),
    "UNAVAILABLE",
  );
  expect(await database.comment.count({ where: { taskId: task.id } })).toBe(0);
  expect(
    await database.notification.count({ where: { taskId: task.id } }),
  ).toBe(0);
  expect(
    await database.checklistItem.count({ where: { taskId: task.id } }),
  ).toBe(0);
});
