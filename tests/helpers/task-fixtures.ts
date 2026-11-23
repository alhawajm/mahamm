import { createHash, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { expect } from "vitest";
import {
  Prisma,
  PrismaClient,
  type Role,
  type Task,
  type User,
} from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import type {
  TaskDatabase,
  TaskErrorCode,
} from "../../src/server/services/tasks";

export const before = new Date("2026-10-28T06:00:00.000Z");
export const instant = new Date("2026-10-28T07:00:00.000Z");
export const due = new Date("2026-10-29T00:00:00.000Z");
export const clock = fixedClock(instant);
export const roleNames = {
  MEMBER: "owner",
  MANAGER: "manager",
  EXECUTIVE: "executive",
  ADMIN: "admin",
} as const;
export const roles = ["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const;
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
export type Persona = keyof typeof actorRoles;
export type TaskActors = Record<Persona, User>;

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

export function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

type TransactionOptions = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};

/** Committed, UUID-owned fixtures; audit history is never updated or removed. */
export function taskFixtures(namespace: string) {
  const database = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: requireTestDatabase(),
      connectionTimeoutMillis: 5000,
    }),
  });
  const prefix = `task-${namespace}-${randomUUID()}`;
  let actors: TaskActors;
  let sequence = 0;

  async function createActors() {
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
    actors = Object.fromEntries(entries) as TaskActors;
    return actors;
  }

  async function cleanup() {
    await database.notification.deleteMany({
      where: {
        OR: [
          { userId: { startsWith: prefix } },
          { actorId: { startsWith: prefix } },
        ],
      },
    });
    await database.task.deleteMany({
      where: {
        OR: [
          { id: { startsWith: prefix } },
          { creatorId: { startsWith: prefix } },
        ],
      },
    });
    await database.project.deleteMany({
      where: { id: { startsWith: prefix } },
    });
    await database.user.deleteMany({ where: { id: { startsWith: prefix } } });
  }

  function fixtureTask(
    overrides: Partial<Prisma.TaskUncheckedCreateInput> = {},
  ) {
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

  async function unchangedAfterRejection(
    task: Task,
    work: () => Promise<unknown>,
    code: TaskErrorCode,
  ) {
    const oldActivity = await activity(task.id);
    await expect(work()).rejects.toMatchObject({ code });
    // Digests prevent rejected private-write assertions from printing content.
    expect(
      fingerprint(await database.task.findUnique({ where: { id: task.id } })),
    ).toBe(fingerprint(task));
    expect(fingerprint(await activity(task.id))).toBe(fingerprint(oldActivity));
  }

  async function withSetting(
    key: string,
    value: Prisma.InputJsonValue | undefined,
    work: () => Promise<void>,
  ) {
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

  function wrappedTransactions(
    wrap: (transaction: Prisma.TransactionClient) => Prisma.TransactionClient,
  ): TaskDatabase {
    const transaction = <T>(
      work: (transaction: Prisma.TransactionClient) => Promise<T>,
      options?: TransactionOptions,
    ) => database.$transaction((client) => work(wrap(client)), options);
    // These services use the callback overload; array transactions are unused.
    return { $transaction: transaction as PrismaClient["$transaction"] };
  }

  return {
    database,
    prefix,
    createActors,
    cleanup,
    fixtureTask,
    fixtureProject,
    activity,
    unchangedAfterRejection,
    withSetting,
    wrappedTransactions,
    connect: async () => {
      await database.$queryRaw`SELECT 1`;
    },
    dispose: async () => {
      await cleanup();
      await database.$disconnect();
    },
  };
}
