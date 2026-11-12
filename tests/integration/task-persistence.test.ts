import { createHash, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import {
  Prisma,
  PrismaClient,
  type Role,
  type Task,
  type User,
} from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  createTask,
  deleteTask,
  getTask,
  updateTask,
  type TaskDatabase,
  type TaskErrorCode,
} from "../../src/server/services/tasks";

function requireTestDatabase(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) throw new Error("Task tests require TEST_DATABASE_URL.");
  try {
    const url = new URL(value);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
    )
      throw new Error();
  } catch {
    throw new Error(
      "Task tests require a dedicated PostgreSQL _test database.",
    );
  }
  return value;
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5000,
  }),
});
const prefix = `task-service-${randomUUID()}`;
const before = new Date("2026-10-28T06:00:00.000Z");
const instant = new Date("2026-10-28T07:00:00.000Z");
const due = new Date("2026-10-29T00:00:00.000Z");
const clock = fixedClock(instant);
const roleNames = {
  MEMBER: "owner",
  MANAGER: "manager",
  EXECUTIVE: "executive",
  ADMIN: "admin",
} as const;
const roles = ["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const;
const actorRoles = {
  owner: "MEMBER",
  creator: "MEMBER",
  requester: "MEMBER",
  reviewer: "MEMBER",
  outsider: "MEMBER",
  manager: "MANAGER",
  executive: "EXECUTIVE",
  admin: "ADMIN",
} as const satisfies Record<string, Role>;
type Persona = keyof typeof actorRoles;
let actors: Record<Persona, User>;
let sequence = 0;

async function cleanupFixtures() {
  await database.task.deleteMany({
    where: {
      OR: [
        { id: { startsWith: prefix } },
        { creatorId: { startsWith: prefix } },
      ],
    },
  });
  await database.project.deleteMany({ where: { id: { startsWith: prefix } } });
  await database.user.deleteMany({ where: { id: { startsWith: prefix } } });
  // Activity references deliberately survive fixture deletion, just as in D-34.
}

beforeAll(async () => {
  await database.$queryRaw`SELECT 1`;
}, 30_000);
beforeEach(async () => {
  const entries = await Promise.all(
    (Object.entries(actorRoles) as [Persona, Role][]).map(
      async ([name, role]) =>
        [
          name,
          await database.user.create({
            data: {
              id: `${prefix}-${name}`,
              microsoftOid: randomUUID(),
              email: `${prefix}-${name}@example.invalid`,
              nameEn: `Task fixture ${name}`,
              role,
              createdAt: before,
              updatedAt: before,
            },
          }),
        ] as const,
    ),
  );
  actors = Object.fromEntries(entries) as Record<Persona, User>;
});
afterEach(cleanupFixtures);
afterAll(async () => {
  await cleanupFixtures();
  await database.$disconnect();
});

function fixtureTask(overrides: Partial<Prisma.TaskUncheckedCreateInput> = {}) {
  return database.task.create({
    data: {
      id: `${prefix}-task-${sequence++}`,
      title: "Task persistence fixture",
      description: "Original context",
      ownerId: actors.owner.id,
      creatorId: actors.creator.id,
      requesterId: actors.requester.id,
      acceptance: "ACCEPTED",
      dueDate: due,
      createdAt: before,
      updatedAt: before,
      lastActivityAt: before,
      ...overrides,
    },
  });
}

function fixtureProject(status: "ACTIVE" | "ARCHIVED" = "ACTIVE") {
  return database.project.create({
    data: {
      id: `${prefix}-project-${sequence++}`,
      name: "Task fixture project",
      ownerId: actors.owner.id,
      status,
      createdAt: before,
      updatedAt: before,
    },
  });
}

function activity(taskId: string) {
  return database.activity.findMany({
    where: { taskId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function unchangedAfterRejection(
  task: Task,
  work: () => Promise<unknown>,
  code: TaskErrorCode,
) {
  const oldActivity = await activity(task.id);
  await expect(work()).rejects.toMatchObject({ code });
  // Compare digests so failed assertions cannot print a private task's content.
  expect(
    fingerprint(await database.task.findUnique({ where: { id: task.id } })),
  ).toBe(fingerprint(task));
  expect(fingerprint(await activity(task.id))).toBe(fingerprint(oldActivity));
}

async function withDeleteWindow(
  value: Prisma.InputJsonValue | undefined,
  work: () => Promise<void>,
) {
  const key = "delete.creatorWindowMinutes";
  const original = await database.setting.findUnique({ where: { key } });
  try {
    if (value === undefined)
      await database.setting.deleteMany({ where: { key } });
    else
      await database.setting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
    await work();
  } finally {
    if (original) {
      const restored =
        original.value === null ? Prisma.JsonNull : original.value;
      await database.setting.upsert({
        where: { key },
        create: { key, value: restored },
        update: { value: restored },
      });
    } else await database.setting.deleteMany({ where: { key } });
  }
}

type TransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};
function wrappedTransactions(
  wrap: (transaction: Prisma.TransactionClient) => Prisma.TransactionClient,
): TaskDatabase {
  const transaction = <T>(
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
    options?: TransactionOptions,
  ) => database.$transaction((client) => work(wrap(client)), options);
  // The service contract uses the callback overload; array transactions are unused.
  return { $transaction: transaction as PrismaClient["$transaction"] };
}

describe("task persistence on isolated PostgreSQL fixtures", () => {
  test.each(roles)(
    "%s creates a self-owned accepted task with explicit clock defaults",
    async (role) => {
      const actor = actors[roleNames[role]];
      const task = await createTask(
        database,
        actor,
        { title: "  Prepare report  " },
        clock,
      );
      expect(task).toMatchObject({
        title: "Prepare report",
        ownerId: actor.id,
        creatorId: actor.id,
        requesterId: actor.id,
        acceptance: "ACCEPTED",
        status: "TODO",
        priority: "NORMAL",
        dueDate: due,
        createdAt: instant,
        updatedAt: instant,
        lastActivityAt: instant,
      });
      expect(await activity(task.id)).toMatchObject([
        {
          taskId: task.id,
          actorId: actor.id,
          type: "CREATED",
          createdAt: instant,
        },
      ]);
      expect(await getTask(database, actor, task.id)).toEqual(task);
    },
  );

  test.each(roles)(
    "%s ordinary assignment remains a pending Inbox request",
    async (role) => {
      const actor = actors[roleNames[role]];
      const task = await createTask(
        database,
        actor,
        { title: "Request", ownerId: actors.reviewer.id },
        clock,
      );
      expect(task).toMatchObject({
        ownerId: actors.reviewer.id,
        creatorId: actor.id,
        requesterId: actor.id,
        acceptance: "PENDING",
        dueDate: null,
      });
    },
  );

  test.each(["MANAGER", "EXECUTIVE", "ADMIN"] as const)(
    "%s must explicitly supply a date for direct assignment",
    async (role) => {
      const actor = actors[roleNames[role]];
      const input = {
        title: "Direct assignment",
        ownerId: actors.reviewer.id,
        assignDirectly: true,
      };
      await expect(
        createTask(database, actor, input, clock),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      const task = await createTask(
        database,
        actor,
        { ...input, dueDate: "2026-10-30" },
        clock,
      );
      expect(task.acceptance).toBe("ACCEPTED");
      expect(task.dueDate?.toISOString()).toBe("2026-10-30T00:00:00.000Z");
    },
  );

  test("a member cannot bypass the Inbox with a direct assignment", async () => {
    await expect(
      createTask(
        database,
        actors.owner,
        {
          title: "Request",
          ownerId: actors.reviewer.id,
          assignDirectly: true,
          dueDate: "2026-10-29",
        },
        clock,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      await database.task.count({ where: { creatorId: actors.owner.id } }),
    ).toBe(0);
  });

  test("self defaults follow Bahrain's calendar after the UTC/business-date boundary", async () => {
    const friday = fixedClock(new Date("2026-10-29T21:05:00.000Z"));
    const task = await createTask(
      database,
      actors.owner,
      { title: "Friday capture" },
      friday,
    );
    expect(task.dueDate?.toISOString()).toBe("2026-11-05T00:00:00.000Z");
  });

  test("creation preserves explicit properties and indexes their normalized content", async () => {
    const project = await fixtureProject();
    const description = "  **Résumé**\nوصف  ";
    const task = await createTask(
      database,
      actors.owner,
      {
        title: "  إِعداد التّقرير  ",
        description,
        requesterId: actors.requester.id,
        projectId: project.id,
        priority: "HIGH",
        dueDate: "2026-10-30",
        dueTime: "16:30",
      },
      clock,
    );
    expect(task).toMatchObject({
      title: "إِعداد التّقرير",
      description,
      requesterId: actors.requester.id,
      projectId: project.id,
      priority: "HIGH",
      dueDate: new Date("2026-10-30T00:00:00.000Z"),
      dueTime: "16:30",
    });
    expect(task.searchText).toContain("اعداد التقرير");
    expect(await activity(task.id)).toMatchObject([
      { type: "CREATED", projectId: project.id },
    ]);
  });

  test("mutations read the injected clock once and reject invalid time before writing", async () => {
    let reads = 0;
    const task = await createTask(
      database,
      actors.owner,
      { title: "Explicit time" },
      {
        now: () => {
          reads++;
          return instant;
        },
      },
    );
    expect(reads).toBe(1);
    expect(task.lastActivityAt).toEqual(instant);
    const invalidClock = fixedClock(instant);
    invalidClock.now = () => new Date(Number.NaN);
    await expect(
      createTask(
        database,
        actors.owner,
        { title: "Invalid time" },
        invalidClock,
      ),
    ).rejects.toThrow(RangeError);
    expect(
      await database.task.count({ where: { creatorId: actors.owner.id } }),
    ).toBe(1);
  });

  test.each(roles)(
    "%s may create a personal private task, but not assign it away",
    async (role) => {
      const actor = actors[roleNames[role]];
      const own = await createTask(
        database,
        actor,
        { title: "Synthetic personal example", isPrivate: true },
        clock,
      );
      expect(own.ownerId).toBe(actor.id);
      expect(own.isPrivate).toBe(true);
      await expect(
        createTask(
          database,
          actor,
          {
            title: "Synthetic personal example",
            isPrivate: true,
            ownerId: actors.reviewer.id,
          },
          clock,
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    },
  );

  test("new references require active users and an active project", async () => {
    await database.user.update({
      where: { id: actors.reviewer.id },
      data: { active: false },
    });
    const archived = await fixtureProject("ARCHIVED");
    for (const reference of [
      { ownerId: actors.reviewer.id },
      { requesterId: actors.reviewer.id },
      { ownerId: "missing-task-fixture-person" },
      { projectId: archived.id },
      { projectId: "missing-task-fixture-project" },
      { ownerId: actors.requester.id, dueTime: "16:00" },
    ])
      await expect(
        createTask(
          database,
          actors.owner,
          { title: "Reference validation", ...reference },
          clock,
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  test("a missing session or a stale deactivated identity cannot create", async () => {
    await expect(
      createTask(database, null, { title: "No session" }, clock),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await database.user.update({
      where: { id: actors.owner.id },
      data: { active: false },
    });
    await expect(
      createTask(
        database,
        actors.owner,
        { title: "Stale active actor" },
        clock,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      await database.task.count({ where: { creatorId: actors.owner.id } }),
    ).toBe(0);
  });

  test.each([
    "owner",
    "creator",
    "requester",
    "manager",
    "executive",
    "admin",
  ] as const)(
    "%s can edit a visible task through their documented relationship",
    async (persona) => {
      const task = await fixtureTask();
      const updated = await updateTask(
        database,
        actors[persona],
        task.id,
        { priority: "HIGH" },
        clock,
      );
      expect(updated.priority).toBe("HIGH");
      expect(updated.lastActivityAt).toEqual(instant);
      expect(updated.updatedAt).toEqual(instant);
      expect(await activity(task.id)).toMatchObject([
        {
          type: "UPDATED",
          actorId: actors[persona].id,
          createdAt: instant,
          data: { fields: ["priority"] },
        },
      ]);
    },
  );

  test("unrelated members and stale management roles cannot edit", async () => {
    const task = await fixtureTask();
    await unchangedAfterRejection(
      task,
      () =>
        updateTask(
          database,
          actors.outsider,
          task.id,
          { priority: "HIGH" },
          clock,
        ),
      "FORBIDDEN",
    );
    await database.user.update({
      where: { id: actors.admin.id },
      data: { role: "MEMBER" },
    });
    await unchangedAfterRejection(
      task,
      () =>
        updateTask(
          database,
          actors.admin,
          task.id,
          { priority: "HIGH" },
          clock,
        ),
      "FORBIDDEN",
    );
  });

  test("anonymous and nonexistent identities cannot read or mutate a task", async () => {
    const task = await fixtureTask();
    await expect(getTask(database, null, task.id)).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    await unchangedAfterRejection(
      task,
      () => updateTask(database, null, task.id, { priority: "HIGH" }, clock),
      "UNAUTHENTICATED",
    );
    await unchangedAfterRejection(
      task,
      () => deleteTask(database, null, task.id, clock),
      "UNAUTHENTICATED",
    );
    await expect(
      getTask(
        database,
        { id: `${prefix}-absent-user`, role: "ADMIN", active: true },
        task.id,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("private reads and mutations conceal existence from every non-owner", async () => {
    const task = await fixtureTask({
      isPrivate: true,
      reviewerId: actors.reviewer.id,
    });
    expect((await getTask(database, actors.owner, task.id)).id).toBe(task.id);
    for (const [name, actor] of Object.entries(actors)) {
      if (name === "owner") continue;
      await expect(getTask(database, actor, task.id)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(
        getTask(database, actor, `${prefix}-absent`),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      await unchangedAfterRejection(
        task,
        () => updateTask(database, actor, task.id, { priority: "HIGH" }, clock),
        "NOT_FOUND",
      );
      await unchangedAfterRejection(
        task,
        () => deleteTask(database, actor, task.id, clock),
        "NOT_FOUND",
      );
    }
  });

  test("field edits preserve content while maintaining normalized search and one grouped audit", async () => {
    const task = await fixtureTask();
    const project = await fixtureProject();
    const description = "  **Keep markdown**\nسياق  ";
    const updated = await updateTask(
      database,
      actors.creator,
      task.id,
      {
        title: "  إِعداد التّقرير  ",
        description,
        requesterId: actors.reviewer.id,
        projectId: project.id,
        priority: "URGENT",
      },
      clock,
    );
    expect(updated.title).toBe("إِعداد التّقرير");
    expect(updated.description).toBe(description);
    expect(updated.searchText).toContain("اعداد التقرير");
    const events = await activity(task.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "UPDATED",
      createdAt: instant,
      projectId: project.id,
    });
    expect(events[0].data).toEqual({
      fields: expect.arrayContaining([
        "title",
        "description",
        "requesterId",
        "projectId",
        "priority",
      ]),
    });
    expect((events[0].data as Prisma.JsonObject).fields).toHaveLength(5);
  });

  test("a no-op patch does not alter timestamps or append Activity", async () => {
    const task = await fixtureTask();
    expect(
      await updateTask(
        database,
        actors.owner,
        task.id,
        { title: `  ${task.title}  `, dueDate: "2026-10-29" },
        clock,
      ),
    ).toEqual(task);
    expect(await activity(task.id)).toEqual([]);
  });

  test("clearing description and project removes stale indexed context", async () => {
    const project = await fixtureProject();
    const task = await fixtureTask({ projectId: project.id });
    const updated = await updateTask(
      database,
      actors.owner,
      task.id,
      { description: null, projectId: null },
      clock,
    );
    expect(updated.description).toBeNull();
    expect(updated.projectId).toBeNull();
    expect(updated.searchText).toBe(task.title.toLowerCase());
    expect(await activity(task.id)).toMatchObject([
      {
        type: "UPDATED",
        projectId: null,
        data: { fields: ["description", "projectId"] },
      },
    ]);
  });

  test("undefined optional properties do not corrupt stored fields or create phantom events", async () => {
    const task = await fixtureTask();
    const updated = await updateTask(
      database,
      actors.owner,
      task.id,
      {
        title: undefined,
        description: undefined,
        dueDate: undefined,
        priority: "HIGH",
      },
      clock,
    );
    expect(updated.title).toBe(task.title);
    expect(updated.description).toBe(task.description);
    expect(updated.dueDate).toEqual(task.dueDate);
    expect(updated.searchText).toContain(task.title.toLowerCase());
    expect(await activity(task.id)).toMatchObject([
      { type: "UPDATED", data: { fields: ["priority"] } },
    ]);
  });

  test("unrelated edits tolerate inactive historical people and archived projects", async () => {
    const project = await fixtureProject("ARCHIVED");
    const task = await fixtureTask({ projectId: project.id });
    await database.user.updateMany({
      where: { id: { in: [actors.owner.id, actors.requester.id] } },
      data: { active: false },
    });
    const updated = await updateTask(
      database,
      actors.creator,
      task.id,
      {
        title: "Current context",
        ownerId: task.ownerId,
        requesterId: task.requesterId,
        projectId: task.projectId,
      },
      clock,
    );
    expect(updated.title).toBe("Current context");
    expect(updated.ownerId).toBe(task.ownerId);
    await unchangedAfterRejection(
      updated,
      () =>
        updateTask(
          database,
          actors.creator,
          task.id,
          { requesterId: actors.owner.id },
          clock,
        ),
      "INVALID_INPUT",
    );
  });

  test("date changes have their own event and an accepted date cannot be cleared", async () => {
    const task = await fixtureTask();
    const updated = await updateTask(
      database,
      actors.owner,
      task.id,
      { dueDate: "2026-10-30", dueTime: "16:30" },
      clock,
    );
    expect(updated.dueDate?.toISOString()).toBe("2026-10-30T00:00:00.000Z");
    expect(updated.dueTime).toBe("16:30");
    expect(await activity(task.id)).toMatchObject([
      { type: "DUE_CHANGED", createdAt: instant },
    ]);
    await unchangedAfterRejection(
      updated,
      () =>
        updateTask(database, actors.owner, task.id, { dueDate: null }, clock),
      "INVALID_INPUT",
    );
    const pending = await fixtureTask({
      acceptance: "PENDING",
      dueTime: "16:30",
    });
    const cleared = await updateTask(
      database,
      actors.creator,
      pending.id,
      { dueDate: null, dueTime: null },
      clock,
    );
    expect(cleared.dueDate).toBeNull();
    expect(cleared.acceptance).toBe("PENDING");
  });

  test("owner changes require management and active people", async () => {
    const task = await fixtureTask();
    await unchangedAfterRejection(
      task,
      () =>
        updateTask(
          database,
          actors.owner,
          task.id,
          { ownerId: actors.outsider.id },
          clock,
        ),
      "FORBIDDEN",
    );
    const updated = await updateTask(
      database,
      actors.manager,
      task.id,
      { ownerId: actors.outsider.id },
      clock,
    );
    expect(updated.ownerId).toBe(actors.outsider.id);
    expect(await activity(task.id)).toMatchObject([
      { type: "OWNER_CHANGED", actorId: actors.manager.id },
    ]);
    await database.user.update({
      where: { id: actors.reviewer.id },
      data: { active: false },
    });
    await unchangedAfterRejection(
      updated,
      () =>
        updateTask(
          database,
          actors.manager,
          task.id,
          { ownerId: actors.reviewer.id },
          clock,
        ),
      "INVALID_INPUT",
    );
  });

  test("Make private requires both creator and owner; role cannot substitute", async () => {
    const task = await fixtureTask();
    for (const persona of [
      "owner",
      "creator",
      "requester",
      "manager",
      "executive",
      "admin",
    ] as const)
      await unchangedAfterRejection(
        task,
        () =>
          updateTask(
            database,
            actors[persona],
            task.id,
            { isPrivate: true },
            clock,
          ),
        "FORBIDDEN",
      );
    const personal = await fixtureTask({ creatorId: actors.owner.id });
    const updated = await updateTask(
      database,
      actors.owner,
      personal.id,
      { isPrivate: true },
      clock,
    );
    expect(updated.isPrivate).toBe(true);
    expect(await activity(personal.id)).toMatchObject([
      { type: "PRIVACY_CHANGED" },
    ]);
  });

  test("private reassignment cannot piggyback on conversion; public sharing is explicit", async () => {
    const task = await fixtureTask({
      creatorId: actors.admin.id,
      ownerId: actors.admin.id,
      isPrivate: true,
    });
    for (const patch of [
      { ownerId: actors.owner.id },
      { isPrivate: false, ownerId: actors.owner.id },
    ])
      await unchangedAfterRejection(
        task,
        () => updateTask(database, actors.admin, task.id, patch, clock),
        "FORBIDDEN",
      );
    const publicTask = await updateTask(
      database,
      actors.admin,
      task.id,
      { isPrivate: false },
      clock,
    );
    expect(publicTask.isPrivate).toBe(false);
    expect((await getTask(database, actors.outsider, task.id)).id).toBe(
      task.id,
    );
    const reassigned = await updateTask(
      database,
      actors.admin,
      task.id,
      { ownerId: actors.owner.id },
      clock,
    );
    expect(reassigned.ownerId).toBe(actors.owner.id);
    expect((await activity(task.id)).map((event) => event.type).sort()).toEqual(
      ["OWNER_CHANGED", "PRIVACY_CHANGED"],
    );
  });

  test("lifecycle, review and identity fields cannot bypass this patch boundary", async () => {
    const task = await fixtureTask();
    for (const patch of [
      { status: "DONE" },
      { acceptance: "ACCEPTED" },
      { creatorId: actors.admin.id },
      { reviewerId: actors.reviewer.id },
      { isBlocked: true },
      {},
    ])
      await unchangedAfterRejection(
        task,
        () => updateTask(database, actors.owner, task.id, patch, clock),
        "INVALID_INPUT",
      );
  });

  test("creator deletion retains immutable prior audit identifiers", async () => {
    await withDeleteWindow(undefined, async () => {
      const task = await createTask(
        database,
        actors.owner,
        { title: "Deletion fixture" },
        clock,
      );
      const existing = await activity(task.id);
      expect(await deleteTask(database, actors.owner, task.id, clock)).toEqual({
        id: task.id,
      });
      expect(
        await database.task.findUnique({ where: { id: task.id } }),
      ).toBeNull();
      const retained = await activity(task.id);
      expect(retained).toHaveLength(2);
      expect(retained.find((event) => event.id === existing[0].id)).toEqual(
        existing[0],
      );
      expect(retained.find((event) => event.type === "DELETED")).toMatchObject({
        taskId: task.id,
        actorId: actors.owner.id,
        createdAt: instant,
      });
    });
  });

  test.each([
    [599999, true],
    [600000, false],
    [-1, false],
  ] as const)(
    "default delete-window age %i ms has allowed=%s",
    async (age, allowed) => {
      await withDeleteWindow(undefined, async () => {
        const task = await fixtureTask({
          creatorId: actors.owner.id,
          createdAt: new Date(instant.getTime() - age),
        });
        if (allowed)
          await expect(
            deleteTask(database, actors.owner, task.id, clock),
          ).resolves.toEqual({ id: task.id });
        else
          await unchangedAfterRejection(
            task,
            () => deleteTask(database, actors.owner, task.id, clock),
            "FORBIDDEN",
          );
      });
    },
  );

  test("a configured delete window is honored without granting management deletion", async () => {
    await withDeleteWindow(2, async () => {
      const task = await fixtureTask({
        creatorId: actors.owner.id,
        createdAt: new Date(instant.getTime() - 120000),
      });
      await unchangedAfterRejection(
        task,
        () => deleteTask(database, actors.owner, task.id, clock),
        "FORBIDDEN",
      );
      const recent = await fixtureTask({
        creatorId: actors.owner.id,
        createdAt: instant,
      });
      for (const persona of [
        "requester",
        "creator",
        "manager",
        "executive",
        "admin",
      ] as const)
        await unchangedAfterRejection(
          recent,
          () => deleteTask(database, actors[persona], recent.id, clock),
          "FORBIDDEN",
        );
    });
  });

  test("invalid delete configuration fails closed and preserves the task", async () => {
    await withDeleteWindow("invalid", async () => {
      const task = await fixtureTask({
        creatorId: actors.owner.id,
        createdAt: instant,
      });
      await unchangedAfterRejection(
        task,
        () => deleteTask(database, actors.owner, task.id, clock),
        "UNAVAILABLE",
      );
    });
  });

  test("audit failure rolls a real task write back atomically", async () => {
    const task = await fixtureTask();
    const failing = wrappedTransactions((transaction) => {
      const wrapped = Object.create(transaction) as Prisma.TransactionClient;
      const auditDelegate = Object.create(
        transaction.activity,
      ) as typeof transaction.activity;
      Object.defineProperty(auditDelegate, "createMany", {
        value: () => {
          throw new Error("Task audit rollback fixture");
        },
      });
      Object.defineProperty(wrapped, "activity", { value: auditDelegate });
      return wrapped;
    });
    await unchangedAfterRejection(
      task,
      () =>
        updateTask(
          failing,
          actors.owner,
          task.id,
          { title: "Must roll back" },
          clock,
        ),
      "UNAVAILABLE",
    );
  });

  test("same-clock concurrent edits retain both fields and exactly their two audit events", async () => {
    const task = await fixtureTask();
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
    await Promise.all([
      updateTask(
        synchronized,
        actors.owner,
        task.id,
        { title: "Concurrent title" },
        clock,
      ),
      updateTask(
        synchronized,
        actors.owner,
        task.id,
        { description: "Concurrent description" },
        clock,
      ),
    ]);
    expect(readers).toBe(2);
    expect(
      await database.task.findUnique({ where: { id: task.id } }),
    ).toMatchObject({
      title: "Concurrent title",
      description: "Concurrent description",
      updatedAt: instant,
    });
    const events = await activity(task.id);
    expect(events).toHaveLength(2);
    expect(
      events.every(
        (event) =>
          event.type === "UPDATED" &&
          event.createdAt.getTime() === instant.getTime(),
      ),
    ).toBe(true);
    expect(
      events
        .map((event) => (event.data as Prisma.JsonObject).fields)
        .flat()
        .sort(),
    ).toEqual(["description", "title"]);
  });
});
