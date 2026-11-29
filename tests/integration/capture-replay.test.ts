import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import type { CaptureReplay } from "../../src/lib/capture-replay";
import { fixedClock } from "../../src/lib/clock";
import { createTask, deleteTask } from "../../src/server/services/tasks";
import {
  taskFixtures,
  clock,
  instant,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("capture-replay");
const { database, prefix } = fixtures;
const owned = { startsWith: prefix };
let actors: TaskActors;
let originalActivityCount: number;
const capturedAt = "2026-10-26T07:00:00.000Z";
const input = {
  title: "Capture receipt fixture",
  dueDate: "2026-10-29",
  checklist: ["First", "Second"],
};
function replay(overrides: Partial<CaptureReplay> = {}): CaptureReplay {
  return {
    actorId: actors.owner.id,
    id: randomUUID(),
    capturedAt,
    ...overrides,
  };
}
function receipts() {
  return database.captureReceipt.findMany({ where: { actorId: owned } });
}
function taskCount() {
  return database.task.count({ where: { creatorId: owned } });
}
function activityCount() {
  return database.activity.count({ where: { actorId: owned } });
}
function notices() {
  return database.notification.findMany({ where: { actorId: owned } });
}
beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
  originalActivityCount = await activityCount();
});
afterEach(async () => {
  await database.captureReceipt.deleteMany({ where: { actorId: owned } });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("late replay preserves captured time and resolved deadline while all business clocks use receipt time", async () => {
  const metadata = replay();
  const receivedAt = new Date("2026-11-05T07:00:00.000Z");
  const values = { ...input, ownerId: actors.reviewer.id };
  const task = await createTask(
    database,
    actors.owner,
    values,
    fixedClock(receivedAt),
    metadata,
  );
  expect(task).toMatchObject({
    createdAt: receivedAt,
    updatedAt: receivedAt,
    lastActivityAt: receivedAt,
    dueDate: new Date("2026-10-29T00:00:00.000Z"),
    acceptance: "PENDING",
  });
  expect(await receipts()).toEqual([
    expect.objectContaining({
      actorId: actors.owner.id,
      id: metadata.id,
      taskId: task.id,
      capturedAt: new Date(capturedAt),
      receivedAt,
    }),
  ]);
  expect((await receipts())[0].requestHash).toMatch(/^[a-f0-9]{64}$/u);
  expect(
    await database.checklistItem.findMany({
      where: { taskId: task.id },
      orderBy: { sortKey: "asc" },
      select: { text: true },
    }),
  ).toEqual([{ text: "First" }, { text: "Second" }]);
  expect(await fixtures.activity(task.id)).toEqual([
    expect.objectContaining({
      type: "CREATED",
      createdAt: receivedAt,
      actorId: actors.owner.id,
    }),
  ]);
  expect(await notices()).toEqual([
    expect.objectContaining({
      type: "REQUEST_RECEIVED",
      createdAt: receivedAt,
      userId: actors.reviewer.id,
    }),
  ]);
});

test("a client clock ahead of the server remains metadata and cannot alter task or audit time", async () => {
  const metadata = replay({ capturedAt: "2099-12-31T23:59:59.000Z" });
  const task = await createTask(database, actors.owner, input, clock, metadata);
  expect(task.createdAt).toEqual(instant);
  expect(task.lastActivityAt).toEqual(instant);
  expect((await fixtures.activity(task.id))[0].createdAt).toEqual(instant);
  expect((await receipts())[0].capturedAt.toISOString()).toBe(
    metadata.capturedAt,
  );
});

test("identical retries reuse the current task without duplicated checklist, activity or notifications", async () => {
  const metadata = replay();
  const values = { ...input, ownerId: actors.reviewer.id };
  const task = await createTask(
    database,
    actors.owner,
    values,
    clock,
    metadata,
  );
  await database.task.update({
    where: { id: task.id },
    data: {
      title: "Current task fixture",
      status: "DONE",
      completedAt: instant,
    },
  });
  const reversed = Object.fromEntries(Object.entries(values).reverse());
  const returned = await createTask(
    database,
    actors.owner,
    reversed,
    fixedClock(new Date("2026-11-05T07:00:00Z")),
    metadata,
  );
  expect(returned).toMatchObject({
    id: task.id,
    title: "Current task fixture",
    status: "DONE",
    createdAt: instant,
  });
  expect(await taskCount()).toBe(1);
  expect(await receipts()).toHaveLength(1);
  expect(
    await database.checklistItem.count({ where: { taskId: task.id } }),
  ).toBe(2);
  expect(await fixtures.activity(task.id)).toHaveLength(1);
  expect(await notices()).toHaveLength(1);
});

test("concurrent replays commit exactly one task and one complete set of side effects", async () => {
  const metadata = replay();
  const values = { ...input, ownerId: actors.reviewer.id };
  const tasks = await Promise.all(
    Array.from({ length: 4 }, () =>
      createTask(database, actors.owner, values, clock, metadata),
    ),
  );
  expect(new Set(tasks.map(({ id }) => id)).size).toBe(1);
  expect(await taskCount()).toBe(1);
  expect(await receipts()).toHaveLength(1);
  expect(
    await database.checklistItem.count({ where: { taskId: tasks[0].id } }),
  ).toBe(2);
  expect(await fixtures.activity(tasks[0].id)).toHaveLength(1);
  expect(await notices()).toHaveLength(1);
});

test("receipt IDs are independently scoped to the authenticated account", async () => {
  const metadata = replay();
  const own = await createTask(database, actors.owner, input, clock, metadata);
  const other = await createTask(database, actors.reviewer, input, clock, {
    ...metadata,
    actorId: actors.reviewer.id,
  });
  expect(own.id).not.toBe(other.id);
  expect(own.creatorId).toBe(actors.owner.id);
  expect(other.creatorId).toBe(actors.reviewer.id);
  expect(await receipts()).toHaveLength(2);
});

test.each(["payload", "timestamp"] as const)(
  "same ID with conflicting %s fails without overwriting the original",
  async (kind) => {
    const metadata = replay();
    const task = await createTask(
      database,
      actors.owner,
      input,
      clock,
      metadata,
    );
    const before = await receipts();
    await expect(
      createTask(
        database,
        actors.owner,
        kind === "payload" ? { ...input, title: "Conflicting capture" } : input,
        clock,
        kind === "timestamp"
          ? { ...metadata, capturedAt: instant.toISOString() }
          : metadata,
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await receipts()).toEqual(before);
    expect(await database.task.findUnique({ where: { id: task.id } })).toEqual(
      task,
    );
    expect(await taskCount()).toBe(1);
    expect(await fixtures.activity(task.id)).toHaveLength(1);
  },
);

test("an Undo/deleted task stays deleted when the same queued capture is replayed later", async () => {
  const metadata = replay();
  const task = await createTask(database, actors.owner, input, clock, metadata);
  const later = fixedClock(new Date(instant.getTime() + 60_000));
  await deleteTask(database, actors.owner, task.id, later);
  await expect(
    createTask(database, actors.owner, input, later, metadata),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(await taskCount()).toBe(0);
  expect(await receipts()).toHaveLength(1);
  expect(
    (await fixtures.activity(task.id)).map(({ type }) => type).sort(),
  ).toEqual(["CREATED", "DELETED"]);
});

test("a receipt never returns a task that became private to someone else", async () => {
  const metadata = replay();
  const task = await createTask(database, actors.owner, input, clock, metadata);
  await database.task.update({
    where: { id: task.id },
    data: { ownerId: actors.reviewer.id, isPrivate: true },
  });
  await expect(
    createTask(database, actors.owner, input, clock, metadata),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(await taskCount()).toBe(1);
  expect(await receipts()).toHaveLength(1);
  expect(await fixtures.activity(task.id)).toHaveLength(1);
});

test("account mismatch and invalid metadata perform no writes", async () => {
  await expect(
    createTask(
      database,
      actors.owner,
      input,
      clock,
      replay({ actorId: actors.reviewer.id }),
    ),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    createTask(database, actors.owner, input, clock, {
      actorId: actors.owner.id,
    }),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(await receipts()).toEqual([]);
  expect(await taskCount()).toBe(0);
  expect(await activityCount()).toBe(originalActivityCount);
});

test("inactive accounts cannot replay receipts and stale roles cannot create privileged assignments", async () => {
  const metadata = replay();
  await createTask(database, actors.owner, input, clock, metadata);
  await database.user.update({
    where: { id: actors.owner.id },
    data: { active: false },
  });
  await expect(
    createTask(database, actors.owner, input, clock, metadata),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    createTask(
      database,
      { ...actors.reviewer, role: "ADMIN" },
      { ...input, ownerId: actors.requester.id, assignDirectly: true },
      clock,
      replay({ actorId: actors.reviewer.id }),
    ),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(await receipts()).toHaveLength(1);
  expect(await taskCount()).toBe(1);
});

test("private captures cannot be routed away, and invalid references leave no receipt reservation", async () => {
  const metadata = replay();
  await expect(
    createTask(
      database,
      actors.owner,
      { ...input, ownerId: actors.reviewer.id, isPrivate: true },
      clock,
      metadata,
    ),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await database.user.update({
    where: { id: actors.reviewer.id },
    data: { active: false },
  });
  await expect(
    createTask(
      database,
      actors.owner,
      { ...input, ownerId: actors.reviewer.id },
      clock,
      metadata,
    ),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(await receipts()).toEqual([]);
  expect(await taskCount()).toBe(0);
  await database.user.update({
    where: { id: actors.reviewer.id },
    data: { active: true },
  });
  expect(
    (
      await createTask(
        database,
        actors.owner,
        { ...input, ownerId: actors.reviewer.id },
        clock,
        metadata,
      )
    ).acceptance,
  ).toBe("PENDING");
});

test.each(["captureReceipt", "activity", "notification"] as const)(
  "failed %s persistence rolls back receipt, task, checklist and every side effect",
  async (delegate) => {
    const metadata = replay();
    const values = { ...input, ownerId: actors.reviewer.id };
    const broken = fixtures.wrappedTransactions(
      (transaction) =>
        new Proxy(transaction, {
          get(target, property, receiver) {
            if (property === delegate)
              return new Proxy(target[property], {
                get(model, operation, modelReceiver) {
                  if (operation === "createMany")
                    return () => {
                      throw new Error(
                        "Synthetic capture receipt persistence failure",
                      );
                    };
                  return Reflect.get(model, operation, modelReceiver);
                },
              });
            return Reflect.get(target, property, receiver);
          },
        }),
    );
    await expect(
      createTask(broken, actors.owner, values, clock, metadata),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(await receipts()).toEqual([]);
    expect(await taskCount()).toBe(0);
    expect(await activityCount()).toBe(originalActivityCount);
    expect(await notices()).toEqual([]);
    const recovered = await createTask(
      database,
      actors.owner,
      values,
      clock,
      metadata,
    );
    expect(
      await database.checklistItem.count({ where: { taskId: recovered.id } }),
    ).toBe(2);
    expect(await receipts()).toHaveLength(1);
  },
);

test("a lost commit response is recovered from the durable receipt without another create", async () => {
  const metadata = replay();
  const values = { ...input, ownerId: actors.reviewer.id };
  const $transaction = (async <T>(
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
    options?: Parameters<typeof database.$transaction>[1],
  ): Promise<T> => {
    await database.$transaction(work, options);
    throw new Error("Synthetic lost commit response");
  }) as typeof database.$transaction;
  await expect(
    createTask({ $transaction }, actors.owner, values, clock, metadata),
  ).rejects.toMatchObject({ code: "UNAVAILABLE" });
  const recovered = await createTask(
    database,
    actors.owner,
    values,
    clock,
    metadata,
  );
  expect(await taskCount()).toBe(1);
  expect(await receipts()).toHaveLength(1);
  expect(
    await database.checklistItem.count({ where: { taskId: recovered.id } }),
  ).toBe(2);
  expect(await fixtures.activity(recovered.id)).toHaveLength(1);
  expect(await notices()).toHaveLength(1);
});
