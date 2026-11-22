import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import type { Prisma, Task } from "../../src/generated/prisma/client";
import { inboxDtoSchema } from "../../src/lib/inbox";
import { calendarDateToStorage } from "../../src/lib/time";
import { getInbox } from "../../src/server/services/inbox";
import { applyInboxAction } from "../../src/server/services/inbox-actions";
import { getProject } from "../../src/server/services/projects";
import { readShellData } from "../../src/server/services/shell";
import { updateTask } from "../../src/server/services/tasks";
import {
  before,
  clock,
  fingerprint,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("inbox");
const { database, fixtureTask, fixtureProject, activity, wrappedTransactions } =
  fixtures;
let actors: TaskActors;
beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

function request(extra: Partial<Prisma.TaskUncheckedCreateInput> = {}) {
  return fixtureTask({ acceptance: "PENDING", dueDate: null, ...extra });
}
function act(
  task: Task,
  actor = actors.owner,
  input: unknown = {
    action: "ACCEPT",
    dueDate: "2026-10-29",
  },
) {
  return applyInboxAction(database, actor, task.id, input, clock);
}
function scoped(ids: readonly string[], rows: readonly { id: string }[]) {
  return rows.map(({ id }) => id).filter((id) => ids.includes(id));
}
async function noChange(
  task: Task,
  work: () => Promise<unknown>,
  code:
    "FORBIDDEN" | "NOT_FOUND" | "INVALID_INPUT" | "CONFLICT" | "UNAVAILABLE",
) {
  const comments = fingerprint(
    await database.comment.findMany({ where: { taskId: task.id } }),
  );
  await fixtures.unchangedAfterRejection(task, work, code);
  expect(
    fingerprint(
      await database.comment.findMany({ where: { taskId: task.id } }),
    ),
  ).toBe(comments);
}

describe("Inbox acceptance, recovery and privacy", () => {
  test("accept confirms the date/time and adds only accepted work to its project", async () => {
    const project = await fixtureProject();
    const task = await request({
      projectId: project.id,
      dueDate: calendarDateToStorage("2026-10-28"),
      dueTime: "16:00",
    });
    await request({ projectId: project.id, acceptance: "DECLINED" });
    expect(
      (await getProject(database, actors.owner, project.id, {}, clock)).tasks,
    ).toHaveLength(0);
    const accepted = await act(task, actors.owner, {
      action: "ACCEPT",
      dueDate: "2026-10-30",
    });
    expect(accepted).toMatchObject({
      acceptance: "ACCEPTED",
      status: "TODO",
      ownerId: task.ownerId,
      dueTime: "16:00",
      updatedAt: instant,
      lastActivityAt: instant,
    });
    expect(accepted.dueDate).toEqual(calendarDateToStorage("2026-10-30"));
    expect(
      (
        await getProject(database, actors.owner, project.id, {}, clock)
      ).tasks.map(({ id }) => id),
    ).toEqual([task.id]);
    expect(
      (await getInbox(database, actors.owner, clock)).received.some(
        ({ id }) => id === task.id,
      ),
    ).toBe(false);
    expect(
      (await getInbox(database, actors.requester, clock)).sent.find(
        ({ id }) => id === task.id,
      )?.outcome,
    ).toBe("ACCEPTED");
    expect(await activity(task.id)).toEqual([
      expect.objectContaining({
        type: "ACCEPTED",
        actorId: actors.owner.id,
        createdAt: instant,
        data: expect.objectContaining({
          dueDate: "2026-10-30",
          dueTime: "16:00",
        }),
      }),
    ]);
  });

  test("only the receiver may answer, even when other participants have elevated roles", async () => {
    const task = await request();
    const target = await fixtureTask();
    const commands = [
      { action: "ACCEPT", dueDate: "2026-10-29" },
      { action: "DECLINE", reason: "NOT_MINE" },
      { action: "ASK", body: "Which version?" },
      { action: "MERGE", targetId: target.id },
    ];
    for (const name of [
      "creator",
      "requester",
      "outsider",
      "manager",
      "executive",
      "admin",
    ] as const)
      for (const command of commands)
        await noChange(
          task,
          () => act(task, actors[name], command),
          "FORBIDDEN",
        );
    await database.user.update({
      where: { id: actors.owner.id },
      data: { active: false },
    });
    await noChange(task, () => act(task), "FORBIDDEN");
  });

  test("invalid, repeated and closed-request decisions cannot mutate state", async () => {
    const task = await request();
    for (const command of [
      { action: "ACCEPT" },
      { action: "ACCEPT", dueDate: "2026-02-30" },
      { action: "ACCEPT", dueDate: "2026-10-29", ownerId: actors.admin.id },
      { action: "DECLINE", reason: "OTHER" },
      { action: "ASK", body: " \n " },
      { action: "MERGE", targetId: task.id },
    ])
      await noChange(
        task,
        () => act(task, actors.owner, command),
        "INVALID_INPUT",
      );
    const accepted = await act(task);
    await noChange(accepted, () => act(task), "CONFLICT");
    const closed = await request({
      status: "DROPPED",
      droppedAt: before,
      dropReason: "Cancelled before triage",
    });
    await noChange(closed, () => act(closed), "CONFLICT");
  });

  test("all decline reasons return the unchanged request to its requester", async () => {
    for (const reason of [
      "NOT_MINE",
      "NO_CAPACITY",
      "NEED_INFO",
      "OTHER",
    ] as const) {
      const task = await request({ dueTime: null });
      const declined = await act(task, actors.owner, {
        action: "DECLINE",
        reason,
        ...(reason === "OTHER" ? { note: "  Needs a different team  " } : {}),
      });
      expect(declined).toMatchObject({
        acceptance: "DECLINED",
        status: "TODO",
        declineReason: reason,
        declineNote: reason === "OTHER" ? "Needs a different team" : null,
        dueDate: null,
        ownerId: task.ownerId,
        creatorId: task.creatorId,
        requesterId: task.requesterId,
      });
      expect(
        (await getInbox(database, actors.owner, clock)).received.some(
          ({ id }) => id === task.id,
        ),
      ).toBe(false);
      expect(
        (await getInbox(database, actors.requester, clock)).sent.find(
          ({ id }) => id === task.id,
        ),
      ).toMatchObject({
        outcome: "DECLINED",
        canRecover: true,
        declineReason: reason,
      });
    }
  });

  test("recovery belongs to the requester rather than the creator or management", async () => {
    const task = await request({
      acceptance: "DECLINED",
      declineReason: "NOT_MINE",
    });
    for (const name of [
      "owner",
      "creator",
      "outsider",
      "manager",
      "executive",
      "admin",
    ] as const)
      for (const command of [
        { action: "REASSIGN", ownerId: actors.reviewer.id },
        { action: "TAKE", dueDate: "2026-10-29" },
      ])
        await noChange(
          task,
          () => act(task, actors[name], command),
          "FORBIDDEN",
        );
    const creatorView = await getInbox(database, actors.creator, clock);
    expect(creatorView.sent.find(({ id }) => id === task.id)).toMatchObject({
      canRecover: false,
      canCancel: true,
    });
  });

  test("reassign keeps request identity and its suggested date while clearing the decline", async () => {
    const task = await request({
      acceptance: "DECLINED",
      declineReason: "OTHER",
      declineNote: "Old explanation",
      dueDate: calendarDateToStorage("2026-10-29"),
      dueTime: "14:30",
    });
    await database.user.update({
      where: { id: actors.outsider.id },
      data: { active: false },
    });
    for (const ownerId of [
      task.ownerId,
      task.requesterId,
      actors.outsider.id,
      `${fixtures.prefix}-missing`,
    ])
      await noChange(
        task,
        () => act(task, actors.requester, { action: "REASSIGN", ownerId }),
        "INVALID_INPUT",
      );
    const updated = await act(task, actors.requester, {
      action: "REASSIGN",
      ownerId: actors.reviewer.id,
    });
    expect(updated).toMatchObject({
      id: task.id,
      creatorId: task.creatorId,
      requesterId: task.requesterId,
      createdAt: before,
      ownerId: actors.reviewer.id,
      acceptance: "PENDING",
      declineReason: null,
      declineNote: null,
      dueDate: task.dueDate,
      dueTime: "14:30",
    });
    expect(
      (await getInbox(database, actors.reviewer, clock)).received.some(
        ({ id }) => id === task.id,
      ),
    ).toBe(true);
    await noChange(updated, () => act(updated, actors.owner), "FORBIDDEN");
  });

  test("do it myself accepts with a date and remains in Sent when all identities converge", async () => {
    const task = await request({
      creatorId: actors.requester.id,
      acceptance: "DECLINED",
      declineReason: "NO_CAPACITY",
    });
    const taken = await act(task, actors.requester, {
      action: "TAKE",
      dueDate: "2026-10-29",
    });
    expect(taken).toMatchObject({
      ownerId: actors.requester.id,
      requesterId: actors.requester.id,
      creatorId: actors.requester.id,
      acceptance: "ACCEPTED",
      declineReason: null,
      declineNote: null,
      dueDate: calendarDateToStorage("2026-10-29"),
    });
    expect(
      (await activity(task.id)).find(({ type }) => type === "ACCEPTED")?.data,
    ).toMatchObject({ action: "TAKE" });
    expect(
      (await getInbox(database, actors.requester, clock)).sent.find(
        ({ id }) => id === task.id,
      )?.outcome,
    ).toBe("ACCEPTED");
  });

  test("Inbox cancellation is sender-only, reasoned and never drops accepted work", async () => {
    for (const acceptance of ["PENDING", "DECLINED"] as const) {
      const task = await request({ acceptance });
      for (const name of [
        "owner",
        "outsider",
        "manager",
        "executive",
        "admin",
      ] as const)
        await noChange(
          task,
          () =>
            act(task, actors[name], {
              action: "DROP",
              reason: "No longer needed",
            }),
          "FORBIDDEN",
        );
      const dropped = await act(
        task,
        acceptance === "PENDING" ? actors.creator : actors.requester,
        { action: "DROP", reason: "  No longer needed  " },
      );
      expect(dropped).toMatchObject({
        acceptance,
        status: "DROPPED",
        droppedAt: instant,
        dropReason: "No longer needed",
      });
      expect(
        (await readShellData(database, actors.owner)).pendingInboxCount,
      ).toBe(0);
      expect(
        (await getInbox(database, actors.requester, clock)).sent.find(
          ({ id }) => id === task.id,
        )?.outcome,
      ).toBe("CANCELLED");
      await noChange(
        dropped,
        () =>
          act(dropped, actors.requester, { action: "DROP", reason: "Again" }),
        "CONFLICT",
      );
    }
    const accepted = await fixtureTask();
    await noChange(
      accepted,
      () =>
        act(accepted, actors.requester, {
          action: "DROP",
          reason: "Wrong endpoint",
        }),
      "CONFLICT",
    );
  });

  test("Ask and requester Reply stay pending and appear on both cards without audit bodies", async () => {
    const task = await request();
    const answer = { action: "REPLY", body: "Use **the latest** version" };
    await noChange(task, () => act(task, actors.requester, answer), "CONFLICT");
    const asked = await act(task, actors.owner, {
      action: "ASK",
      body: "Which version?",
    });
    expect(asked.acceptance).toBe("PENDING");
    expect(
      (await getInbox(database, actors.requester, clock)).sent.find(
        ({ id }) => id === task.id,
      )?.canReply,
    ).toBe(true);
    await noChange(asked, () => act(task, actors.creator, answer), "FORBIDDEN");
    const replied = await act(task, actors.requester, answer);
    expect(replied).toMatchObject({
      acceptance: "PENDING",
      status: "TODO",
      lastActivityAt: instant,
    });
    for (const name of ["owner", "requester"] as const) {
      const view = await getInbox(database, actors[name], clock);
      const card = [...view.received, ...view.sent].find(
        ({ id }) => id === task.id,
      );
      expect(card?.comments.map(({ body }) => body).sort()).toEqual(
        ["Which version?", answer.body].sort(),
      );
    }
    const events = await activity(task.id);
    expect(events).toHaveLength(2);
    expect(
      events.every(
        ({ type, data }) =>
          type === "COMMENTED" &&
          typeof data === "object" &&
          data !== null &&
          "commentId" in data,
      ),
    ).toBe(true);
    expect(JSON.stringify(events).includes(answer.body)).toBe(false);
  });

  test("a former receiver's question does not reopen Reply when reassigned back at the same clock", async () => {
    const task = await request();
    await act(task, actors.owner, { action: "ASK", body: "Old question" });
    await act(task, actors.owner, { action: "DECLINE", reason: "NOT_MINE" });
    await act(task, actors.requester, {
      action: "REASSIGN",
      ownerId: actors.reviewer.id,
    });
    await act(task, actors.reviewer, { action: "DECLINE", reason: "NOT_MINE" });
    const current = await act(task, actors.requester, {
      action: "REASSIGN",
      ownerId: actors.owner.id,
    });
    expect(
      (await getInbox(database, actors.requester, clock)).sent.find(
        ({ id }) => id === task.id,
      )?.canReply,
    ).toBe(false);
    await noChange(
      current,
      () =>
        act(task, actors.requester, { action: "REPLY", body: "Stale answer" }),
      "CONFLICT",
    );
    await act(task, actors.owner, { action: "ASK", body: "New question" });
    expect(
      (await getInbox(database, actors.requester, clock)).sent.find(
        ({ id }) => id === task.id,
      )?.canReply,
    ).toBe(true);
    await expect(
      act(task, actors.requester, { action: "REPLY", body: "Current answer" }),
    ).resolves.toMatchObject({ acceptance: "PENDING" });
  });

  test("For me shows pending open requests, with Chairman first and newest within each group", async () => {
    const normalOld = await request({
      createdAt: new Date("2026-10-26T07:00:00Z"),
    });
    const executive = await request({
      requesterId: actors.executive.id,
      createdAt: new Date("2026-10-25T07:00:00Z"),
    });
    const normalNew = await request({ createdAt: before });
    const accepted = await fixtureTask({
      dueDate: calendarDateToStorage("2026-10-29"),
    });
    const hidden = await request({
      ownerId: actors.outsider.id,
      isPrivate: true,
    });
    const declined = await request({ acceptance: "DECLINED" });
    const dropped = await request({
      status: "DROPPED",
      droppedAt: before,
      dropReason: "Cancelled",
    });
    const view = inboxDtoSchema.parse(
      await getInbox(database, actors.owner, clock),
    );
    expect(
      scoped(
        [
          normalOld.id,
          executive.id,
          normalNew.id,
          accepted.id,
          hidden.id,
          declined.id,
          dropped.id,
        ],
        view.received,
      ),
    ).toEqual([executive.id, normalNew.id, normalOld.id]);
    expect(
      view.received.find(({ id }) => id === executive.id)?.fromChairman,
    ).toBe(true);
    expect(view.workloadCount).toBe(1);
    expect(
      (await readShellData(database, actors.owner)).pendingInboxCount,
    ).toBe(3);
  });

  test("Sent includes distinct creator/requester perspectives but excludes ordinary personal tasks and outsiders", async () => {
    const task = await request();
    const accepted = await fixtureTask();
    const personal = await fixtureTask({
      ownerId: actors.requester.id,
      creatorId: actors.requester.id,
      requesterId: actors.requester.id,
    });
    for (const name of ["creator", "requester"] as const) {
      const view = await getInbox(database, actors[name], clock);
      expect(
        scoped([task.id, accepted.id, personal.id], view.sent).sort(),
      ).toEqual([task.id, accepted.id].sort());
    }
    await database.taskHelper.create({
      data: { taskId: task.id, userId: actors.outsider.id },
    });
    expect(
      (await getInbox(database, actors.outsider, clock)).sent.some(
        ({ id }) => id === task.id,
      ),
    ).toBe(false);
  });

  test("every role excludes another owner's private requests, comments and merge candidates", async () => {
    const hidden = await request({
      ownerId: actors.outsider.id,
      title: "inbox-private-probe-title",
      description: "inbox-private-probe-body",
      isPrivate: true,
    });
    await database.comment.create({
      data: {
        taskId: hidden.id,
        authorId: actors.outsider.id,
        body: "inbox-private-probe-comment",
        createdAt: before,
      },
    });
    await fixtureTask({
      ownerId: actors.outsider.id,
      isPrivate: true,
      title: "inbox-private-probe-target",
    });
    await request();
    for (const name of [
      "owner",
      "creator",
      "requester",
      "manager",
      "executive",
      "admin",
    ] as const) {
      const view = await getInbox(database, actors[name], clock);
      expect(
        [...view.received, ...view.sent, ...view.mergeTargets].some(
          ({ id }) => id === hidden.id,
        ),
      ).toBe(false);
      expect(JSON.stringify(view).includes("inbox-private-probe-")).toBe(false);
      await noChange(hidden, () => act(hidden, actors[name]), "NOT_FOUND");
    }
  });

  test("merge closes the source, adds one helper and retains the outcome after target deletion", async () => {
    const task = await request();
    const target = await fixtureTask({ title: "Existing accepted work" });
    await database.taskHelper.create({
      data: { taskId: target.id, userId: actors.requester.id },
    });
    const merged = await act(task, actors.owner, {
      action: "MERGE",
      targetId: target.id,
    });
    expect(merged).toMatchObject({
      acceptance: "PENDING",
      status: "DROPPED",
      duplicateOfId: target.id,
      droppedAt: instant,
      isBlocked: false,
    });
    expect(
      await database.taskHelper.count({
        where: { taskId: target.id, userId: actors.requester.id },
      }),
    ).toBe(1);
    expect(
      (await activity(task.id)).find(({ type }) => type === "MERGED")?.data,
    ).toMatchObject({ targetId: target.id, requesterId: actors.requester.id });
    expect(
      (await readShellData(database, actors.owner)).pendingInboxCount,
    ).toBe(0);
    expect(
      (await getInbox(database, actors.requester, clock)).sent.find(
        ({ id }) => id === task.id,
      ),
    ).toMatchObject({
      outcome: "MERGED",
      mergedInto: target.title,
      canRecover: false,
      canCancel: false,
    });
    await database.task.delete({ where: { id: target.id } });
    expect(
      (await getInbox(database, actors.requester, clock)).sent.find(
        ({ id }) => id === task.id,
      ),
    ).toMatchObject({ outcome: "MERGED", mergedInto: null });
  });

  test("merge rejects private targets including the receiver's own personal work", async () => {
    const task = await request();
    const own = await fixtureTask({
      ownerId: actors.owner.id,
      creatorId: actors.owner.id,
      isPrivate: true,
    });
    const hidden = await fixtureTask({
      ownerId: actors.outsider.id,
      isPrivate: true,
    });
    const view = await getInbox(database, actors.owner, clock);
    expect(
      view.mergeTargets.some(({ id }) => id === own.id || id === hidden.id),
    ).toBe(false);
    await noChange(
      task,
      () => act(task, actors.owner, { action: "MERGE", targetId: own.id }),
      "FORBIDDEN",
    );
    await noChange(
      task,
      () => act(task, actors.owner, { action: "MERGE", targetId: hidden.id }),
      "NOT_FOUND",
    );
    expect(
      await database.taskHelper.count({
        where: { taskId: { in: [own.id, hidden.id] } },
      }),
    ).toBe(0);
  });

  test("a member may merge into a colleague's open shared task without ordinary edit authority", async () => {
    const task = await request();
    const target = await fixtureTask({
      ownerId: actors.outsider.id,
      creatorId: actors.outsider.id,
      requesterId: actors.outsider.id,
      status: "IN_PROGRESS",
      startedAt: before,
      dueDate: calendarDateToStorage("2026-11-01"),
      dueTime: "15:30",
    });
    const unavailable = [
      await fixtureTask({ status: "DONE", completedAt: before }),
      await fixtureTask({ acceptance: "PENDING" }),
      await fixtureTask({ acceptance: "DECLINED" }),
    ];
    const view = await getInbox(database, actors.owner, clock);
    expect(view.mergeTargets.some(({ id }) => id === target.id)).toBe(true);
    expect(
      view.mergeTargets.some(({ id }) =>
        unavailable.some((row) => row.id === id),
      ),
    ).toBe(false);
    for (const candidate of unavailable)
      await noChange(
        task,
        () =>
          act(task, actors.owner, { action: "MERGE", targetId: candidate.id }),
        "FORBIDDEN",
      );
    const merged = await act(task, actors.owner, {
      action: "MERGE",
      targetId: target.id,
    });
    expect(merged).toMatchObject({
      status: "DROPPED",
      duplicateOfId: target.id,
      acceptance: "PENDING",
    });
    const saved = await database.task.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(saved).toMatchObject({
      ownerId: target.ownerId,
      creatorId: target.creatorId,
      requesterId: target.requesterId,
      status: target.status,
      acceptance: target.acceptance,
      dueDate: target.dueDate,
      dueTime: target.dueTime,
      startedAt: target.startedAt,
    });
    expect(
      await database.taskHelper.count({
        where: { taskId: target.id, userId: actors.requester.id },
      }),
    ).toBe(1);
    await expect(
      updateTask(
        database,
        actors.owner,
        target.id,
        { title: "Unauthorized edit" },
        clock,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("audit failure rolls back merge, helper changes and Ask comments together", async () => {
    const task = await request();
    const target = await fixtureTask();
    for (const command of [
      { action: "MERGE", targetId: target.id },
      { action: "ASK", body: "Rollback question" },
    ]) {
      const failing = wrappedTransactions((transaction) => {
        let audits = 0;
        const wrapped = Object.create(transaction) as Prisma.TransactionClient;
        const delegate = Object.create(
          transaction.activity,
        ) as typeof transaction.activity;
        Object.defineProperty(delegate, "createMany", {
          value: (args: Prisma.ActivityCreateManyArgs) => {
            audits++;
            if (audits === (command.action === "MERGE" ? 2 : 1))
              throw new Error("Inbox rollback fixture");
            return transaction.activity.createMany(args);
          },
        });
        Object.defineProperty(wrapped, "activity", { value: delegate });
        return wrapped;
      });
      await noChange(
        task,
        () => applyInboxAction(failing, actors.owner, task.id, command, clock),
        "UNAVAILABLE",
      );
    }
    expect(
      fingerprint(await database.task.findUnique({ where: { id: target.id } })),
    ).toBe(fingerprint(target));
    expect(
      await database.taskHelper.count({ where: { taskId: target.id } }),
    ).toBe(0);
    expect(await activity(target.id)).toHaveLength(0);
  });

  test("concurrent accept and decline commit exactly one decision", async () => {
    const task = await request();
    let readers = 0;
    let release: () => void = () => undefined;
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const synchronized = wrappedTransactions((transaction) => {
      const wrapped = Object.create(transaction) as Prisma.TransactionClient;
      const delegate = Object.create(
        transaction.task,
      ) as typeof transaction.task;
      Object.defineProperty(delegate, "findFirst", {
        value: async (args: Prisma.TaskFindFirstArgs) => {
          const result = await transaction.task.findFirst(args);
          if (result?.id === task.id && readers < 2) {
            readers++;
            if (readers === 2) release();
            await bothRead;
          }
          return result;
        },
      });
      Object.defineProperty(wrapped, "task", { value: delegate });
      return wrapped;
    });
    const results = await Promise.allSettled([
      applyInboxAction(
        synchronized,
        actors.owner,
        task.id,
        { action: "ACCEPT", dueDate: "2026-10-29" },
        clock,
      ),
      applyInboxAction(
        synchronized,
        actors.owner,
        task.id,
        { action: "DECLINE", reason: "NO_CAPACITY" },
        clock,
      ),
    ]);
    expect(readers).toBe(2);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { code: "CONFLICT" },
    });
    const saved = await database.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(["ACCEPTED", "DECLINED"]).toContain(saved.acceptance);
    expect(await activity(task.id)).toHaveLength(1);
    if (saved.acceptance === "ACCEPTED")
      expect(saved.dueDate).toEqual(calendarDateToStorage("2026-10-29"));
    else expect(saved.declineReason).toBe("NO_CAPACITY");
  });

  test("Inbox reloads actor activity instead of trusting stale session claims", async () => {
    await expect(getInbox(database, null, clock)).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    await database.user.update({
      where: { id: actors.owner.id },
      data: { active: false },
    });
    await expect(
      getInbox(
        database,
        { ...actors.owner, active: true, role: "ADMIN" },
        clock,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
