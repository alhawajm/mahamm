import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  PrismaClient,
  type Prisma,
  type Role,
} from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  completeOwnOnboarding,
  getOwnOnboarding,
} from "../../src/server/services/onboarding";
import {
  readProjectHeading,
  readShellData,
} from "../../src/server/services/shell";

function requireTestDatabase(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (!value)
    throw new Error("Onboarding integration tests require TEST_DATABASE_URL.");
  try {
    const url = new URL(value);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
    )
      throw new Error();
  } catch {
    throw new Error(
      "Onboarding tests require an isolated PostgreSQL _test database.",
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
const before = new Date("2026-10-28T06:00:00.000Z");
const clock = fixedClock(new Date("2026-10-28T07:00:00.000Z"));
class RollbackFixture extends Error {}
beforeAll(async () => {
  await database.$queryRaw`SELECT 1`;
}, 30_000);
afterAll(() => database.$disconnect());
async function isolated(
  work: (transaction: Prisma.TransactionClient) => Promise<void>,
) {
  try {
    await database.$transaction(
      async (transaction) => {
        await work(transaction);
        throw new RollbackFixture();
      },
      { timeout: 15_000, isolationLevel: "RepeatableRead" },
    );
  } catch (error) {
    if (!(error instanceof RollbackFixture)) throw error;
  }
}
async function fixtureUser(
  transaction: Prisma.TransactionClient,
  role: Role = "MEMBER",
  suffix = "self",
) {
  return transaction.user.create({
    data: {
      microsoftOid: `onboarding-fixture-${suffix}`,
      email: `onboarding-${suffix}@example.invalid`,
      nameEn: `Welcome ${suffix}`,
      nameAr: "ترحيب",
      role,
      locale: "ar",
      theme: "DARK",
      createdAt: before,
      updatedAt: before,
    },
  });
}

describe("Welcome completion on rollback-only PostgreSQL fixtures", () => {
  test.each(["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const)(
    "%s completes only self and preserves saved preferences and identity",
    async (role) => {
      await isolated(async (transaction) => {
        const self = await fixtureUser(transaction, role);
        const other = await fixtureUser(transaction, "MEMBER", "other");
        expect(await getOwnOnboarding(transaction, self)).toEqual({
          onboardedAt: null,
        });
        expect(
          await completeOwnOnboarding(transaction, self, {}, clock),
        ).toEqual({ onboardedAt: clock.now() });
        const completed = await transaction.user.findUniqueOrThrow({
          where: { id: self.id },
        });
        expect(completed).toEqual({
          ...self,
          onboardedAt: clock.now(),
          updatedAt: clock.now(),
        });
        expect(
          await completeOwnOnboarding(
            transaction,
            self,
            {},
            fixedClock(new Date("2026-10-29T07:00:00.000Z")),
          ),
        ).toEqual({ onboardedAt: clock.now() });
        expect(
          await transaction.user.findUniqueOrThrow({ where: { id: self.id } }),
        ).toEqual(completed);
        expect(
          await transaction.user.findUniqueOrThrow({ where: { id: other.id } }),
        ).toEqual(other);
      });
    },
  );
  test("rejects identity-bearing input without completing either user", async () => {
    await isolated(async (transaction) => {
      const self = await fixtureUser(transaction);
      const other = await fixtureUser(transaction, "ADMIN", "other");
      await expect(
        completeOwnOnboarding(transaction, self, { userId: other.id }, clock),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      expect(
        await transaction.user.findUniqueOrThrow({ where: { id: self.id } }),
      ).toEqual(self);
      expect(
        await transaction.user.findUniqueOrThrow({ where: { id: other.id } }),
      ).toEqual(other);
    });
  });
  test("fails closed after deactivation or deletion with a stale actor", async () => {
    await isolated(async (transaction) => {
      const self = await fixtureUser(transaction);
      const disabled = await transaction.user.update({
        where: { id: self.id },
        data: { active: false, updatedAt: before },
      });
      await expect(
        completeOwnOnboarding(transaction, self, {}, clock),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(getOwnOnboarding(transaction, self)).rejects.toMatchObject({
        code: "CONFLICT",
      });
      expect(
        await transaction.user.findUniqueOrThrow({ where: { id: self.id } }),
      ).toEqual(disabled);
      await transaction.user.delete({ where: { id: self.id } });
      await expect(
        completeOwnOnboarding(transaction, self, {}, clock),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });
  });
});

describe("shell count and project privacy on real PostgreSQL", () => {
  test.each(["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const)(
    "%s receives only own pending count and own active project pins",
    async (role) => {
      await isolated(async (transaction) => {
        const self = await fixtureUser(transaction, role);
        const other = await fixtureUser(transaction, "MEMBER", "other");
        await transaction.task.createMany({
          data: [
            {
              id: "shell-self-public",
              ownerId: self.id,
              creatorId: self.id,
              requesterId: other.id,
              acceptance: "PENDING",
              isPrivate: false,
            },
            {
              id: "shell-self-private",
              ownerId: self.id,
              creatorId: self.id,
              requesterId: self.id,
              acceptance: "PENDING",
              isPrivate: true,
            },
            {
              id: "shell-other-public",
              ownerId: other.id,
              creatorId: self.id,
              requesterId: self.id,
              acceptance: "PENDING",
              isPrivate: false,
            },
            {
              id: "shell-other-private",
              ownerId: other.id,
              creatorId: self.id,
              requesterId: self.id,
              acceptance: "PENDING",
              isPrivate: true,
            },
            {
              id: "shell-self-accepted",
              ownerId: self.id,
              creatorId: self.id,
              requesterId: self.id,
              acceptance: "ACCEPTED",
              isPrivate: false,
            },
            {
              id: "shell-self-declined",
              ownerId: self.id,
              creatorId: self.id,
              requesterId: self.id,
              acceptance: "DECLINED",
              isPrivate: false,
            },
            {
              id: "shell-self-cancelled",
              ownerId: self.id,
              creatorId: other.id,
              requesterId: other.id,
              acceptance: "PENDING",
              status: "DROPPED" as const,
              isPrivate: false,
            },
          ].map((row) => ({
            ...row,
            acceptance: row.acceptance as "PENDING" | "ACCEPTED" | "DECLINED",
            title: "Synthetic fixture",
            createdAt: before,
            updatedAt: before,
            lastActivityAt: before,
          })),
        });
        await transaction.project.createMany({
          data: [
            { id: "shell-own-active", name: "Zeta", status: "ACTIVE" },
            { id: "shell-own-active-two", name: "Alpha", status: "ACTIVE" },
            { id: "shell-own-archived", name: "Archived", status: "ARCHIVED" },
            { id: "shell-other-pin", name: "Other pin", status: "ACTIVE" },
            { id: "shell-unpinned", name: "Unpinned", status: "ACTIVE" },
          ].map((row) => ({
            ...row,
            status: row.status as "ACTIVE" | "ARCHIVED",
            ownerId: self.id,
            createdAt: before,
            updatedAt: before,
          })),
        });
        await transaction.projectPin.createMany({
          data: [
            { userId: self.id, projectId: "shell-own-active" },
            { userId: self.id, projectId: "shell-own-active-two" },
            { userId: self.id, projectId: "shell-own-archived" },
            { userId: other.id, projectId: "shell-other-pin" },
          ],
        });
        expect(await readShellData(transaction, self)).toEqual({
          pendingInboxCount: 2,
          pinnedProjects: [
            { id: "shell-own-active-two", name: "Alpha" },
            { id: "shell-own-active", name: "Zeta" },
          ],
        });
        expect(
          await readProjectHeading(transaction, self, "shell-unpinned"),
        ).toEqual({ id: "shell-unpinned", name: "Unpinned" });
        expect(
          await readProjectHeading(transaction, self, "shell-own-archived"),
        ).toBeNull();
        expect(
          await readProjectHeading(transaction, self, "missing-project"),
        ).toBeNull();
        await expect(
          readProjectHeading(transaction, null, "shell-unpinned"),
        ).rejects.toThrow("FORBIDDEN");
        await expect(
          readProjectHeading(
            transaction,
            { ...self, active: false },
            "shell-unpinned",
          ),
        ).rejects.toThrow("FORBIDDEN");
        await transaction.task.delete({ where: { id: "shell-other-private" } });
        expect((await readShellData(transaction, self)).pendingInboxCount).toBe(
          2,
        );
        expect(
          (await readShellData(transaction, other)).pendingInboxCount,
        ).toBe(1);
        await expect(
          readShellData(transaction, { ...self, active: false }),
        ).rejects.toThrow("FORBIDDEN");
      });
    },
  );
});
