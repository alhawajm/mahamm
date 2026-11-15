import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import {
  createTask,
  deleteTask,
  getTask,
} from "../../src/server/services/tasks";
import {
  clock,
  fingerprint,
  instant,
  roleNames,
  roles,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("capture-checklist");
const { database, activity, wrappedTransactions } = fixtures;
let actors: TaskActors;
beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

describe("atomic capture checklist creation", () => {
  test.each(roles)(
    "%s saves the supplied checklist order and creator identity",
    async (role) => {
      const actor = actors[roleNames[role]];
      const checklist = Array.from(
        { length: 15 },
        (_, index) => `Step ${15 - index}`,
      );
      checklist.splice(2, 0, "الخطوة الثانية 🧪", "Step 15");
      const task = await createTask(
        database,
        actor,
        {
          title: "Capture checklist",
          requesterId: actors.requester.id,
          checklist,
        },
        clock,
      );
      expect(task).toMatchObject({
        creatorId: actor.id,
        requesterId: actors.requester.id,
        ownerId: actor.id,
        acceptance: "ACCEPTED",
        createdAt: instant,
      });
      const items = await database.checklistItem.findMany({
        where: { taskId: task.id },
        orderBy: { sortKey: "asc" },
      });
      expect(items.map((item) => item.text)).toEqual(checklist);
      expect(items.every((item) => !item.done && item.taskId === task.id)).toBe(
        true,
      );
      expect(new Set(items.map((item) => item.sortKey)).size).toBe(
        checklist.length,
      );
      expect(await activity(task.id)).toMatchObject([
        { actorId: actor.id, type: "CREATED", data: {}, createdAt: instant },
      ]);
    },
  );

  test("another owner still receives a pending request containing the checklist", async () => {
    const task = await createTask(
      database,
      actors.admin,
      {
        title: "Request with steps",
        ownerId: actors.reviewer.id,
        checklist: ["Prepare", "Review"],
      },
      clock,
    );
    expect(task.acceptance).toBe("PENDING");
    expect(task.dueDate).toBeNull();
    expect(
      await database.checklistItem.count({ where: { taskId: task.id } }),
    ).toBe(2);
  });

  test("private checklist tasks remain owner-only", async () => {
    const task = await createTask(
      database,
      actors.owner,
      {
        title: "Personal capture",
        isPrivate: true,
        checklist: ["Personal step"],
      },
      clock,
    );
    expect((await getTask(database, actors.owner, task.id)).id).toBe(task.id);
    for (const actor of [actors.outsider, actors.manager, actors.admin])
      await expect(getTask(database, actor, task.id)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    await expect(
      createTask(
        database,
        actors.owner,
        {
          title: "Disallowed private assignment",
          isPrivate: true,
          ownerId: actors.reviewer.id,
          checklist: ["Step"],
        },
        clock,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test.each([undefined, []].map((checklist) => [checklist]))(
    "omitted/empty checklist creates no child records: %j",
    async (checklist) => {
      const task = await createTask(
        database,
        actors.owner,
        {
          title: "Plain capture",
          ...(checklist === undefined ? {} : { checklist }),
        },
        clock,
      );
      expect(
        await database.checklistItem.count({ where: { taskId: task.id } }),
      ).toBe(0);
    },
  );

  test("invalid checklist input leaves no task, checklist or audit write", async () => {
    const originalActivity = await database.activity.count({
      where: { actorId: actors.owner.id },
    });
    await expect(
      createTask(
        database,
        actors.owner,
        {
          title: "Invalid steps",
          checklist: ["First", "  "],
        },
        clock,
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(
      await database.task.count({ where: { creatorId: actors.owner.id } }),
    ).toBe(0);
    expect(
      await database.checklistItem.count({
        where: { task: { creatorId: actors.owner.id } },
      }),
    ).toBe(0);
    expect(
      await database.activity.count({ where: { actorId: actors.owner.id } }),
    ).toBe(originalActivity);
  });

  test("audit failure rolls task and nested checklist creation back together", async () => {
    const priorActivity = await database.activity.findMany({
      where: { actorId: actors.owner.id },
      orderBy: { id: "asc" },
    });
    const failing = wrappedTransactions((transaction) => {
      const wrapped = Object.create(transaction) as Prisma.TransactionClient;
      const auditDelegate = Object.create(
        transaction.activity,
      ) as typeof transaction.activity;
      Object.defineProperty(auditDelegate, "createMany", {
        value: () => {
          throw new Error("Checklist audit rollback fixture");
        },
      });
      Object.defineProperty(wrapped, "activity", { value: auditDelegate });
      return wrapped;
    });
    await expect(
      createTask(
        failing,
        actors.owner,
        {
          title: "Atomic capture",
          checklist: ["One", "Two"],
        },
        clock,
      ),
    ).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(
      await database.task.count({ where: { creatorId: actors.owner.id } }),
    ).toBe(0);
    expect(
      await database.checklistItem.count({
        where: { task: { creatorId: actors.owner.id } },
      }),
    ).toBe(0);
    expect(
      fingerprint(
        await database.activity.findMany({
          where: { actorId: actors.owner.id },
          orderBy: { id: "asc" },
        }),
      ),
    ).toBe(fingerprint(priorActivity));
  });

  test("Undo removes checklist rows while preserving the original audit", async () => {
    const task = await createTask(
      database,
      actors.owner,
      {
        title: "Undo capture",
        checklist: ["One", "Two"],
      },
      clock,
    );
    const created = await activity(task.id);
    await deleteTask(database, actors.owner, task.id, clock);
    expect(
      await database.task.findUnique({ where: { id: task.id } }),
    ).toBeNull();
    expect(
      await database.checklistItem.count({ where: { taskId: task.id } }),
    ).toBe(0);
    const history = await activity(task.id);
    const original = history.filter((entry) =>
      created.some((old) => old.id === entry.id),
    );
    expect(fingerprint(original)).toBe(fingerprint(created));
    expect(history.map((entry) => entry.type).sort()).toEqual([
      "CREATED",
      "DELETED",
    ]);
  });
});
