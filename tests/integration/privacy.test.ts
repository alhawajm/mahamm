import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { seedDatabase } from "../../prisma/seed";
import { PrismaClient } from "../../src/generated/prisma/client";
import { can, visibleTasksWhere } from "../../src/server/auth/permissions";

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString)
  throw new Error("Privacy tests require TEST_DATABASE_URL.");
const testUrl = new URL(connectionString);
if (
  !["postgres:", "postgresql:"].includes(testUrl.protocol) ||
  !decodeURIComponent(testUrl.pathname.slice(1)).endsWith("_test")
) {
  throw new Error(
    "Privacy tests require an isolated PostgreSQL _test database.",
  );
}
const database = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

describe("owner-only private tasks on real PostgreSQL", () => {
  beforeAll(() => seedDatabase(database), 60_000);
  afterAll(() => database.$disconnect());

  test("every role sees public tasks plus exactly its own private tasks", async () => {
    const actors = await database.user.findMany({
      where: { id: { startsWith: "seed-user-" } },
      select: { id: true, role: true, active: true },
    });
    const privateTasks = await database.task.findMany({
      where: { isPrivate: true },
      select: { id: true, ownerId: true },
    });
    expect(actors).toHaveLength(9);
    expect(privateTasks).toHaveLength(2);
    for (const actor of actors) {
      const tasks = await database.task.findMany({
        where: visibleTasksWhere(actor),
        select: {
          id: true,
          ownerId: true,
          creatorId: true,
          requesterId: true,
          isPrivate: true,
        },
      });
      const ownPrivateIds = privateTasks
        .filter((task) => task.ownerId === actor.id)
        .map((task) => task.id)
        .sort();
      expect(
        tasks
          .filter((task) => task.isPrivate)
          .map((task) => task.id)
          .sort(),
      ).toEqual(ownPrivateIds);
      expect(tasks).toHaveLength(58 + ownPrivateIds.length);
      for (const task of tasks)
        expect(can(actor, "task.read", task)).toBe(true);
    }
  });

  test("list, lookup and count filters retain privacy when combined with OR conditions", async () => {
    const actors = await database.user.findMany({
      where: { id: { startsWith: "seed-user-" } },
      select: { id: true, role: true, active: true },
    });
    const privateTasks = await database.task.findMany({
      where: { isPrivate: true },
      select: { id: true, ownerId: true },
    });
    for (const actor of actors) {
      const where = {
        AND: [
          visibleTasksWhere(actor),
          {
            OR: [
              { isPrivate: true },
              { id: { in: privateTasks.map((task) => task.id) } },
            ],
          },
        ],
      };
      const expected = privateTasks.filter(
        (task) => task.ownerId === actor.id,
      ).length;
      expect(await database.task.count({ where })).toBe(expected);
      for (const task of privateTasks) {
        const found = await database.task.findFirst({
          where: { AND: [visibleTasksWhere(actor), { id: task.id }] },
          select: { id: true },
        });
        expect(Boolean(found)).toBe(task.ownerId === actor.id);
      }
    }
  });

  test("missing and inactive actors receive no task rows", async () => {
    for (const actor of [
      null,
      undefined,
      { id: "seed-user-mohamed", role: "ADMIN" as const, active: false },
    ]) {
      expect(
        await database.task.count({ where: visibleTasksWhere(actor) }),
      ).toBe(0);
    }
  });
});
