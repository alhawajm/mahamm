import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import type {
  Prisma,
  Task,
  TaskStatus,
} from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  changeTaskBlock,
  changeTaskStatus,
  getTaskWipOptions,
} from "../../src/server/services/task-lifecycle";
import {
  updateTask,
  type TaskErrorCode,
} from "../../src/server/services/tasks";
import {
  before,
  instant,
  clock,
  fingerprint,
  taskFixtures,
  type Persona,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("lifecycle");
const {
  database,
  prefix,
  fixtureTask,
  activity,
  wrappedTransactions,
  withSetting,
} = fixtures;
let actors: TaskActors;
beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

type Command =
  | "START"
  | "PAUSE"
  | "COMPLETE"
  | "SEND_FOR_REVIEW"
  | "APPROVE"
  | "RETURN"
  | "DROP"
  | "REOPEN";
function input(action: Command) {
  if (action === "START") return { action, startAnyway: true };
  if (action === "SEND_FOR_REVIEW")
    return { action, reviewerId: actors.reviewer.id };
  if (action === "RETURN")
    return { action, comment: "Please adjust the heading." };
  if (action === "DROP") return { action, reason: "No longer needed." };
  return { action };
}
function taskAt(
  status: TaskStatus,
  extra: Partial<Prisma.TaskUncheckedCreateInput> = {},
) {
  return fixtureTask({
    status,
    reviewerId: actors.reviewer.id,
    startedAt: status === "TODO" ? null : before,
    completedAt: status === "DONE" ? before : null,
    droppedAt: status === "DROPPED" ? before : null,
    dropReason: status === "DROPPED" ? "Earlier cancellation." : null,
    ...extra,
  });
}
function actorFor(action: Command) {
  return action === "APPROVE" || action === "RETURN"
    ? actors.reviewer
    : actors.owner;
}
async function unchanged(
  task: Task,
  work: () => Promise<unknown>,
  code: TaskErrorCode,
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
const validTransitions: readonly [Command, TaskStatus, TaskStatus][] = [
  ["START", "TODO", "IN_PROGRESS"],
  ["PAUSE", "IN_PROGRESS", "TODO"],
  ["COMPLETE", "TODO", "DONE"],
  ["COMPLETE", "IN_PROGRESS", "DONE"],
  ["SEND_FOR_REVIEW", "IN_PROGRESS", "IN_REVIEW"],
  ["APPROVE", "IN_REVIEW", "DONE"],
  ["RETURN", "IN_REVIEW", "IN_PROGRESS"],
  ["DROP", "TODO", "DROPPED"],
  ["DROP", "IN_PROGRESS", "DROPPED"],
  ["DROP", "IN_REVIEW", "DROPPED"],
  ["REOPEN", "DONE", "TODO"],
  ["REOPEN", "DROPPED", "TODO"],
];
const commands: readonly Command[] = [
  "START",
  "PAUSE",
  "COMPLETE",
  "SEND_FOR_REVIEW",
  "APPROVE",
  "RETURN",
  "DROP",
  "REOPEN",
];
const statuses: readonly TaskStatus[] = [
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "DONE",
  "DROPPED",
];
// The test-owned contract defines all 40 pairs, independently of production rules.
const forbiddenTransitions = commands.flatMap((action) =>
  statuses
    .filter(
      (status) =>
        !validTransitions.some(
          ([validAction, validSource]) =>
            validAction === action && validSource === status,
        ),
    )
    .map((status) => [action, status] as const),
);

describe("accepted task lifecycle on real PostgreSQL", () => {
  test.each(validTransitions)(
    "%s from %s reaches %s with audit and injected timestamps",
    async (action, from, to) => {
      const task = await taskAt(from);
      const updated = await changeTaskStatus(
        database,
        actorFor(action),
        task.id,
        input(action),
        clock,
      );
      expect(updated.status).toBe(to);
      expect(updated.lastActivityAt).toEqual(instant);
      expect(updated.updatedAt).toEqual(instant);
      expect(updated.ownerId).toBe(task.ownerId);
      expect(updated.acceptance).toBe("ACCEPTED");
      const events = await activity(task.id);
      const primary =
        action === "DROP"
          ? "DROPPED"
          : action === "REOPEN"
            ? "REOPENED"
            : "STATUS_CHANGED";
      expect(events.map((event) => event.type)).toContain(primary);
      expect(
        events.every(
          (event) => event.createdAt.getTime() === instant.getTime(),
        ),
      ).toBe(true);
      if (action === "COMPLETE" && from === "TODO")
        expect(updated.startedAt).toBeNull();
      if (action === "REOPEN")
        expect(updated).toMatchObject({
          completedAt: null,
          droppedAt: null,
          dropReason: null,
          startedAt: task.startedAt,
        });
    },
  );

  test.each(forbiddenTransitions)(
    "%s rejects source %s without partial writes",
    async (action, status) => {
      const task = await taskAt(status);
      await unchanged(
        task,
        () =>
          changeTaskStatus(
            database,
            actorFor(action),
            task.id,
            input(action),
            clock,
          ),
        "CONFLICT",
      );
    },
  );

  test.each([
    "owner",
    "creator",
    "requester",
    "manager",
    "executive",
    "admin",
  ] as const)(
    "ordinary %s authority is enforced by the service",
    async (persona) => {
      const task = await taskAt("TODO");
      expect(
        (
          await changeTaskStatus(
            database,
            actors[persona],
            task.id,
            input("START"),
            clock,
          )
        ).status,
      ).toBe("IN_PROGRESS");
    },
  );

  test("reviewer selection alone does not grant ordinary authority, and stale management cannot act", async () => {
    const task = await taskAt("TODO");
    for (const persona of ["outsider", "reviewer"] as const)
      await unchanged(
        task,
        () =>
          changeTaskStatus(
            database,
            actors[persona],
            task.id,
            input("START"),
            clock,
          ),
        "FORBIDDEN",
      );
    await database.user.update({
      where: { id: actors.admin.id },
      data: { role: "MEMBER" },
    });
    await unchanged(
      task,
      () =>
        changeTaskStatus(
          database,
          actors.admin,
          task.id,
          input("START"),
          clock,
        ),
      "FORBIDDEN",
    );
  });

  test.each(["PENDING", "DECLINED"] as const)(
    "%s work requires acceptance and cancellation remains sender-only",
    async (acceptance) => {
      const task = await taskAt("TODO", { acceptance, dueDate: null });
      await unchanged(
        task,
        () =>
          changeTaskStatus(
            database,
            actors.owner,
            task.id,
            input("START"),
            clock,
          ),
        "CONFLICT",
      );
      await unchanged(
        task,
        () =>
          changeTaskBlock(
            database,
            actors.owner,
            task.id,
            { action: "BLOCK", reason: "Waiting." },
            clock,
          ),
        "CONFLICT",
      );
      for (const persona of [
        "owner",
        "reviewer",
        "manager",
        "executive",
        "admin",
      ] as const)
        await unchanged(
          task,
          () =>
            changeTaskStatus(
              database,
              actors[persona],
              task.id,
              input("DROP"),
              clock,
            ),
          "FORBIDDEN",
        );
      for (const persona of ["creator", "requester"] as const) {
        const request = await taskAt("TODO", { acceptance, dueDate: null });
        const dropped = await changeTaskStatus(
          database,
          actors[persona],
          request.id,
          input("DROP"),
          clock,
        );
        expect(dropped).toMatchObject({
          status: "DROPPED",
          acceptance,
          dueDate: null,
          droppedAt: instant,
          dropReason: "No longer needed.",
        });
        await unchanged(
          dropped,
          () =>
            changeTaskStatus(
              database,
              actors[persona],
              request.id,
              input("REOPEN"),
              clock,
            ),
          "CONFLICT",
        );
      }
    },
  );

  test("private status and block commands conceal existence from members, reviewers and management", async () => {
    const task = await taskAt("IN_REVIEW", { isPrivate: true });
    for (const persona of [
      "creator",
      "requester",
      "reviewer",
      "outsider",
      "manager",
      "executive",
      "admin",
    ] as const) {
      await unchanged(
        task,
        () =>
          changeTaskStatus(
            database,
            actors[persona],
            task.id,
            input("APPROVE"),
            clock,
          ),
        "NOT_FOUND",
      );
      await unchanged(
        task,
        () =>
          changeTaskBlock(
            database,
            actors[persona],
            task.id,
            { action: "BLOCK", reason: "Waiting." },
            clock,
          ),
        "NOT_FOUND",
      );
      await expect(
        changeTaskStatus(
          database,
          actors[persona],
          `${prefix}-missing`,
          input("APPROVE"),
          clock,
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  });

  test("only the selected reviewer can approve or return; selection is not a management privilege", async () => {
    const task = await taskAt("IN_REVIEW");
    for (const persona of [
      "owner",
      "creator",
      "requester",
      "manager",
      "executive",
      "admin",
    ] as const)
      for (const action of ["APPROVE", "RETURN"] as const)
        await unchanged(
          task,
          () =>
            changeTaskStatus(
              database,
              actors[persona],
              task.id,
              input(action),
              clock,
            ),
          "FORBIDDEN",
        );
    const returned = await changeTaskStatus(
      database,
      actors.reviewer,
      task.id,
      input("RETURN"),
      clock,
    );
    expect(returned.status).toBe("IN_PROGRESS");
    const comments = await database.comment.findMany({
      where: { taskId: task.id },
    });
    expect(comments).toMatchObject([
      {
        authorId: actors.reviewer.id,
        body: "Please adjust the heading.",
        createdAt: instant,
      },
    ]);
    expect(comments).toHaveLength(1);
    expect(await activity(task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "COMMENTED",
          data: { commentId: comments[0].id },
        }),
        expect.objectContaining({ type: "STATUS_CHANGED" }),
      ]),
    );
    await database.user.update({
      where: { id: actors.reviewer.id },
      data: { active: false },
    });
    const waiting = await taskAt("IN_REVIEW");
    await unchanged(
      waiting,
      () =>
        changeTaskStatus(
          database,
          actors.reviewer,
          waiting.id,
          input("APPROVE"),
          clock,
        ),
      "FORBIDDEN",
    );
  });

  test("review defaults are explicit, active and visible; self-review is allowed", async () => {
    const task = await taskAt("IN_PROGRESS");
    const defaulted = await changeTaskStatus(
      database,
      actors.owner,
      task.id,
      { action: "SEND_FOR_REVIEW" },
      clock,
    );
    expect(defaulted.reviewerId).toBe(actors.requester.id);
    const selfRequested = await taskAt("IN_PROGRESS", {
      requesterId: actors.owner.id,
      reviewerId: null,
    });
    await unchanged(
      selfRequested,
      () =>
        changeTaskStatus(
          database,
          actors.owner,
          selfRequested.id,
          { action: "SEND_FOR_REVIEW" },
          clock,
        ),
      "INVALID_INPUT",
    );
    await database.user.update({
      where: { id: actors.reviewer.id },
      data: { active: false },
    });
    for (const reviewerId of [actors.reviewer.id, `${prefix}-missing-reviewer`])
      await unchanged(
        selfRequested,
        () =>
          changeTaskStatus(
            database,
            actors.owner,
            selfRequested.id,
            { action: "SEND_FOR_REVIEW", reviewerId },
            clock,
          ),
        "INVALID_INPUT",
      );
    const privateTask = await taskAt("IN_PROGRESS", {
      isPrivate: true,
      creatorId: actors.owner.id,
    });
    await unchanged(
      privateTask,
      () =>
        changeTaskStatus(
          database,
          actors.owner,
          privateTask.id,
          { action: "SEND_FOR_REVIEW" },
          clock,
        ),
      "INVALID_INPUT",
    );
    const selected = await changeTaskStatus(
      database,
      actors.owner,
      privateTask.id,
      { action: "SEND_FOR_REVIEW", reviewerId: actors.owner.id },
      clock,
    );
    expect(selected.reviewerId).toBe(actors.owner.id);
    expect(
      (
        await changeTaskStatus(
          database,
          actors.owner,
          privateTask.id,
          { action: "APPROVE" },
          clock,
        )
      ).status,
    ).toBe("DONE");
  });

  test("reasons and return comments are required and cannot smuggle protected fields", async () => {
    const task = await taskAt("IN_REVIEW");
    for (const command of [
      { action: "RETURN" },
      { action: "RETURN", comment: " \n " },
      { action: "RETURN", comment: "bad\u0000body" },
      { action: "DROP", reason: " " },
      { action: "DROP", reason: "bad\u0000reason" },
      { action: "APPROVE", ownerId: actors.reviewer.id },
    ])
      await unchanged(
        task,
        () =>
          changeTaskStatus(database, actors.reviewer, task.id, command, clock),
        "INVALID_INPUT",
      );
    await unchanged(
      task,
      () =>
        changeTaskBlock(
          database,
          actors.owner,
          task.id,
          { action: "BLOCK", reason: " " },
          clock,
        ),
      "INVALID_INPUT",
    );
  });

  test("first start survives pause, return, completion and reopening", async () => {
    const task = await taskAt("TODO");
    const steps: readonly [Command, Persona][] = [
      ["START", "owner"],
      ["PAUSE", "owner"],
      ["START", "owner"],
      ["SEND_FOR_REVIEW", "owner"],
      ["RETURN", "reviewer"],
      ["COMPLETE", "owner"],
      ["REOPEN", "owner"],
      ["START", "owner"],
    ];
    for (const [index, [action, persona]] of steps.entries()) {
      const at = fixedClock(new Date(instant.getTime() + index * 1000));
      const updated = await changeTaskStatus(
        database,
        actors[persona],
        task.id,
        input(action),
        at,
      );
      expect(updated.startedAt).toEqual(instant);
      if (action === "REOPEN")
        expect(updated).toMatchObject({
          completedAt: null,
          droppedAt: null,
          dropReason: null,
        });
    }
  });

  test("return initializes a missing historical start and never prompts for WIP", async () => {
    await withSetting("wip.softLimit", 0, async () => {
      const task = await taskAt("IN_REVIEW", { startedAt: null });
      const returned = await changeTaskStatus(
        database,
        actors.reviewer,
        task.id,
        input("RETURN"),
        clock,
      );
      expect(returned).toMatchObject({
        status: "IN_PROGRESS",
        startedAt: instant,
      });
    });
  });

  test("blocking records reason/time, unblocking records duration, and repeats do not reset history", async () => {
    const task = await taskAt("TODO");
    const blocked = await changeTaskBlock(
      database,
      actors.owner,
      task.id,
      { action: "BLOCK", reason: "Waiting for approval." },
      clock,
    );
    expect(blocked).toMatchObject({
      isBlocked: true,
      blockedReason: "Waiting for approval.",
      blockedSince: instant,
      lastActivityAt: instant,
    });
    await unchanged(
      blocked,
      () =>
        changeTaskBlock(
          database,
          actors.owner,
          task.id,
          { action: "BLOCK", reason: "Waiting for approval." },
          clock,
        ),
      "CONFLICT",
    );
    const later = fixedClock(new Date(instant.getTime() + 90000));
    const unblocked = await changeTaskBlock(
      database,
      actors.owner,
      task.id,
      { action: "UNBLOCK" },
      later,
    );
    expect(unblocked).toMatchObject({
      isBlocked: false,
      blockedReason: null,
      blockedSince: null,
      lastActivityAt: later.now(),
    });
    expect(await activity(task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "BLOCKED",
          data: expect.objectContaining({ reason: "Waiting for approval." }),
        }),
        expect.objectContaining({
          type: "UNBLOCKED",
          data: expect.objectContaining({ durationMs: 90000 }),
        }),
      ]),
    );
    await unchanged(
      unblocked,
      () =>
        changeTaskBlock(
          database,
          actors.owner,
          task.id,
          { action: "UNBLOCK" },
          later,
        ),
      "CONFLICT",
    );
  });

  test.each(["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "DROPPED"] as const)(
    "block commands respect open/closed status %s",
    async (status) => {
      const task = await taskAt(status);
      const work = () =>
        changeTaskBlock(
          database,
          actors.owner,
          task.id,
          { action: "BLOCK", reason: "Waiting." },
          clock,
        );
      if (status === "DONE" || status === "DROPPED")
        await unchanged(task, work, "CONFLICT");
      else expect((await work()).isBlocked).toBe(true);
    },
  );

  test.each([null, new Date("2026-10-28T07:00:00.001Z")])(
    "invalid blocked-since %s fails closed",
    async (blockedSince) => {
      const task = await taskAt("TODO", {
        isBlocked: true,
        blockedReason: "Waiting.",
        blockedSince,
      });
      await unchanged(
        task,
        () =>
          changeTaskBlock(
            database,
            actors.owner,
            task.id,
            { action: "UNBLOCK" },
            clock,
          ),
        "CONFLICT",
      );
      await unchanged(
        task,
        () =>
          changeTaskStatus(
            database,
            actors.owner,
            task.id,
            input("COMPLETE"),
            clock,
          ),
        "CONFLICT",
      );
    },
  );

  for (const command of ["COMPLETE", "DROP"] as const) {
    test.each(["2026-10-27", "2026-10-28", "2026-10-29"])(
      `${command} clears only future planning and closes a block atomically: %s`,
      async (date) => {
        const plannedDate = new Date(`${date}T00:00:00.000Z`);
        const task = await taskAt("TODO", {
          isBlocked: true,
          blockedReason: "Waiting.",
          blockedSince: before,
          plannedDate,
        });
        const updated = await changeTaskStatus(
          database,
          actors.owner,
          task.id,
          input(command),
          clock,
        );
        expect(updated).toMatchObject({
          isBlocked: false,
          blockedReason: null,
          blockedSince: null,
          plannedDate: date > "2026-10-28" ? null : plannedDate,
        });
        const events = await activity(task.id);
        expect(events).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              type: "UNBLOCKED",
              data: { durationMs: 3600000, byClosing: true },
            }),
          ]),
        );
        const primary = events.find(
          (event) =>
            event.type === (command === "DROP" ? "DROPPED" : "STATUS_CHANGED"),
        );
        expect(primary).toBeDefined();
        if (date > "2026-10-28")
          expect(primary?.data).toHaveProperty("clearedPlannedDate");
        else expect(primary?.data).not.toHaveProperty("clearedPlannedDate");
      },
    );
  }

  test("closing preserves the Bahrain-current planning date after UTC midnight divergence", async () => {
    const at = fixedClock(new Date("2026-10-28T21:05:00.000Z"));
    const plannedDate = new Date("2026-10-29T00:00:00.000Z");
    const task = await taskAt("TODO", {
      plannedDate,
      isBlocked: true,
      blockedReason: "Momentary block.",
      blockedSince: at.now(),
    });
    const updated = await changeTaskStatus(
      database,
      actors.owner,
      task.id,
      input("COMPLETE"),
      at,
    );
    expect(updated.plannedDate).toEqual(plannedDate);
    expect(await activity(task.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "UNBLOCKED",
          data: { durationMs: 0, byClosing: true },
        }),
      ]),
    );
  });

  test.each(["COMPLETE", "APPROVE"] as const)(
    "%s freezes the completion owner and deadline even after later edits",
    async (action) => {
      const task = await taskAt(action === "APPROVE" ? "IN_REVIEW" : "TODO", {
        dueTime: "16:30",
      });
      await changeTaskStatus(
        database,
        actorFor(action),
        task.id,
        input(action),
        clock,
      );
      const completion = (await activity(task.id)).find(
        (event) => event.type === "STATUS_CHANGED",
      );
      if (!completion)
        throw new Error("The completion audit event is missing.");
      expect(completion.data).toHaveProperty("completion", {
        ownerId: actors.owner.id,
        dueDate: "2026-10-29",
        dueTime: "16:30",
        deadlineAt: "2026-10-29T13:30:00.000Z",
      });
      await updateTask(
        database,
        actors.admin,
        task.id,
        { ownerId: actors.outsider.id, dueDate: "2026-11-01" },
        clock,
      );
      expect(
        await database.activity.findUnique({ where: { id: completion.id } }),
      ).toEqual(completion);
    },
  );

  test("WIP is a confirmed soft limit and counts only visible accepted in-progress work", async () => {
    await withSetting("wip.softLimit", undefined, async () => {
      await taskAt("IN_PROGRESS");
      await taskAt("IN_PROGRESS");
      await taskAt("IN_PROGRESS", { acceptance: "PENDING" });
      await taskAt("IN_REVIEW");
      await taskAt("DONE");
      await taskAt("IN_PROGRESS", { ownerId: actors.outsider.id });
      const task = await taskAt("TODO");
      expect(
        (
          await changeTaskStatus(
            database,
            actors.owner,
            task.id,
            { action: "START" },
            clock,
          )
        ).status,
      ).toBe("IN_PROGRESS");
      const fourth = await taskAt("TODO");
      await unchanged(
        fourth,
        () =>
          changeTaskStatus(
            database,
            actors.owner,
            fourth.id,
            { action: "START" },
            clock,
          ),
        "WIP_LIMIT",
      );
      expect(
        (
          await changeTaskStatus(
            database,
            actors.owner,
            fourth.id,
            input("START"),
            clock,
          )
        ).status,
      ).toBe("IN_PROGRESS");
    });
  });

  test("another owner's private WIP does not create a threshold signal for management", async () => {
    await withSetting("wip.softLimit", 1, async () => {
      await taskAt("IN_PROGRESS", { isPrivate: true });
      const task = await taskAt("TODO");
      await unchanged(
        task,
        () =>
          changeTaskStatus(
            database,
            actors.owner,
            task.id,
            { action: "START" },
            clock,
          ),
        "WIP_LIMIT",
      );
      expect(
        (
          await changeTaskStatus(
            database,
            actors.manager,
            task.id,
            { action: "START" },
            clock,
          )
        ).status,
      ).toBe("IN_PROGRESS");
    });
  });

  test("pause options expose only visible accepted active work the caller can pause", async () => {
    const target = await taskAt("TODO");
    const newer = await taskAt("IN_PROGRESS", {
      startedAt: instant,
      creatorId: actors.outsider.id,
      requesterId: actors.outsider.id,
    });
    const older = await taskAt("IN_PROGRESS");
    const personal = await taskAt("IN_PROGRESS", {
      isPrivate: true,
      creatorId: actors.owner.id,
      requesterId: actors.owner.id,
      startedAt: null,
    });
    await taskAt("IN_PROGRESS", { acceptance: "PENDING" });
    await taskAt("IN_PROGRESS", { acceptance: "DECLINED" });
    await taskAt("IN_PROGRESS", { ownerId: actors.outsider.id });
    await taskAt("IN_PROGRESS", { dueDate: null });
    await taskAt("IN_REVIEW");
    const choices = (...tasks: Task[]) => ({
      pauseOptions: tasks.map(({ id, title }) => ({ id, title })),
    });
    await expect(
      getTaskWipOptions(database, actors.owner, target.id, clock),
    ).resolves.toEqual(choices(older, newer, personal));
    await expect(
      getTaskWipOptions(database, actors.manager, target.id, clock),
    ).resolves.toEqual(choices(older, newer));
    await expect(
      getTaskWipOptions(database, actors.creator, target.id, clock),
    ).resolves.toEqual(choices(older));
    await expect(
      getTaskWipOptions(database, actors.outsider, target.id, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      getTaskWipOptions(database, actors.manager, personal.id, clock),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      getTaskWipOptions(database, actors.owner, older.id, clock),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("pausing one active task and starting another preserves load above the soft limit", async () => {
    await withSetting("wip.softLimit", 1, async () => {
      const target = await taskAt("TODO");
      const source = await taskAt("IN_PROGRESS");
      const unchangedActive = await taskAt("IN_PROGRESS");
      await unchanged(
        target,
        () =>
          changeTaskStatus(
            database,
            actors.owner,
            target.id,
            { action: "START" },
            clock,
          ),
        "WIP_LIMIT",
      );
      await expect(
        changeTaskStatus(
          database,
          actors.owner,
          target.id,
          {
            action: "START",
            pauseTaskId: source.id,
          },
          clock,
        ),
      ).resolves.toMatchObject({
        id: target.id,
        status: "IN_PROGRESS",
        startedAt: instant,
      });
      await expect(
        database.task.findUnique({ where: { id: source.id } }),
      ).resolves.toMatchObject({ status: "TODO", startedAt: before });
      await expect(
        database.task.findUnique({ where: { id: unchangedActive.id } }),
      ).resolves.toEqual(unchangedActive);
      await expect(
        database.task.count({
          where: {
            ownerId: actors.owner.id,
            acceptance: "ACCEPTED",
            status: "IN_PROGRESS",
          },
        }),
      ).resolves.toBe(2);
      await expect(activity(source.id)).resolves.toEqual([
        expect.objectContaining({
          actorId: actors.owner.id,
          type: "STATUS_CHANGED",
          data: { action: "PAUSE", from: "IN_PROGRESS", to: "TODO" },
        }),
      ]);
      await expect(activity(target.id)).resolves.toEqual([
        expect.objectContaining({
          actorId: actors.owner.id,
          type: "STATUS_CHANGED",
          data: { action: "START", from: "TODO", to: "IN_PROGRESS" },
        }),
      ]);
    });
  });

  test("a withdrawn or unauthorized pause selection leaves the start and candidate unchanged", async () => {
    const target = await taskAt("TODO");
    const wrongOwner = await taskAt("IN_PROGRESS", {
      ownerId: actors.outsider.id,
    });
    const protectedTask = await taskAt("IN_PROGRESS", { isPrivate: true });
    const uneditable = await taskAt("IN_PROGRESS", {
      creatorId: actors.outsider.id,
    });
    const stale = await taskAt("TODO");
    const pending = await taskAt("IN_PROGRESS", { acceptance: "PENDING" });
    const start = (id: string) =>
      changeTaskStatus(
        database,
        actors.creator,
        target.id,
        {
          action: "START",
          pauseTaskId: id,
        },
        clock,
      );
    await unchanged(target, () => start(target.id), "INVALID_INPUT");
    await unchanged(target, () => start("missing-task"), "CONFLICT");
    for (const candidate of [
      wrongOwner,
      protectedTask,
      uneditable,
      stale,
      pending,
    ]) {
      await unchanged(target, () => start(candidate.id), "CONFLICT");
      expect(
        fingerprint(
          await database.task.findUnique({ where: { id: candidate.id } }),
        ),
      ).toBe(fingerprint(candidate));
      await expect(activity(candidate.id)).resolves.toEqual([]);
    }
  });

  test("a failed START audit rolls back both task states and the PAUSE audit", async () => {
    const target = await taskAt("TODO");
    const source = await taskAt("IN_PROGRESS");
    let auditWrites = 0;
    const failing = wrappedTransactions((transaction) => {
      const wrapped = Object.create(transaction) as Prisma.TransactionClient;
      const delegate = Object.create(
        transaction.activity,
      ) as typeof transaction.activity;
      Object.defineProperty(delegate, "createMany", {
        value: (args: Prisma.ActivityCreateManyArgs) => {
          auditWrites++;
          if (auditWrites === 2) throw new Error("Lifecycle rollback fixture");
          return transaction.activity.createMany(args);
        },
      });
      Object.defineProperty(wrapped, "activity", { value: delegate });
      return wrapped;
    });
    await unchanged(
      target,
      () =>
        changeTaskStatus(
          failing,
          actors.owner,
          target.id,
          {
            action: "START",
            pauseTaskId: source.id,
          },
          clock,
        ),
      "UNAVAILABLE",
    );
    expect(auditWrites).toBe(2);
    await expect(
      database.task.findUnique({ where: { id: source.id } }),
    ).resolves.toEqual(source);
    await expect(activity(source.id)).resolves.toEqual([]);
  });

  test("invalid WIP configuration fails closed without task or audit writes", async () => {
    const task = await taskAt("TODO");
    for (const value of [-1, 1.5, "invalid"])
      await withSetting("wip.softLimit", value, async () => {
        await unchanged(
          task,
          () =>
            changeTaskStatus(
              database,
              actors.owner,
              task.id,
              { action: "START" },
              clock,
            ),
          "UNAVAILABLE",
        );
      });
  });

  test("Return audit failure rolls back the task and newly written comment", async () => {
    const task = await taskAt("IN_REVIEW");
    const failing = wrappedTransactions((transaction) => {
      const wrapped = Object.create(transaction) as Prisma.TransactionClient;
      const delegate = Object.create(
        transaction.activity,
      ) as typeof transaction.activity;
      Object.defineProperty(delegate, "createMany", {
        value: () => {
          throw new Error("Lifecycle rollback fixture");
        },
      });
      Object.defineProperty(wrapped, "activity", { value: delegate });
      return wrapped;
    });
    await unchanged(
      task,
      () =>
        changeTaskStatus(
          failing,
          actors.reviewer,
          task.id,
          input("RETURN"),
          clock,
        ),
      "UNAVAILABLE",
    );
  });

  test("competing terminal commands serialize to exactly one committed winner", async () => {
    const task = await taskAt("TODO");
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
      changeTaskStatus(
        synchronized,
        actors.owner,
        task.id,
        input("COMPLETE"),
        clock,
      ),
      changeTaskStatus(
        synchronized,
        actors.owner,
        task.id,
        input("DROP"),
        clock,
      ),
    ]);
    expect(readers).toBe(2);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected?.reason).toMatchObject({ code: "CONFLICT" });
    const stored = await database.task.findUniqueOrThrow({
      where: { id: task.id },
    });
    expect(["DONE", "DROPPED"]).toContain(stored.status);
    expect(
      stored.status === "DONE" ? stored.completedAt : stored.droppedAt,
    ).toEqual(instant);
    expect(
      stored.status === "DONE" ? stored.droppedAt : stored.completedAt,
    ).toBeNull();
    expect(await activity(task.id)).toHaveLength(1);
  });
});
