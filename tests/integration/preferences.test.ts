import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  PrismaClient,
  type Prisma,
  type Role,
} from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import { updateOwnPreferences } from "../../src/server/services/preferences";
import {
  getOwnProjectView,
  updateOwnProjectView,
} from "../../src/server/services/project-view";

function requireTestDatabaseUrl(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (!value)
    throw new Error("Preference integration tests require TEST_DATABASE_URL.");
  try {
    const url = new URL(value);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
    )
      throw new Error();
  } catch {
    throw new Error(
      "Preference integration tests require a dedicated PostgreSQL _test database.",
    );
  }
  return value;
}
const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabaseUrl(),
    connectionTimeoutMillis: 5000,
  }),
});
const before = new Date("2026-10-28T06:00:00.000Z");
const clock = fixedClock(new Date("2026-10-28T07:00:00.000Z"));
class RollbackFixture extends Error {}
beforeAll(async () => {
  await database.$queryRaw`SELECT 1`;
}, 30_000);
async function isolated(
  work: (transaction: Prisma.TransactionClient) => Promise<void>,
) {
  try {
    await database.$transaction(
      async (transaction) => {
        await work(transaction);
        throw new RollbackFixture();
      },
      { timeout: 15000, isolationLevel: "RepeatableRead" },
    );
  } catch (error) {
    if (!(error instanceof RollbackFixture)) throw error;
  }
}
async function createUser(
  transaction: Prisma.TransactionClient,
  role: Role = "MEMBER",
) {
  return transaction.user.create({
    data: {
      microsoftOid: "f16a52b8-647f-4a40-a513-9239a1675231",
      email: "preferences-self@example.invalid",
      nameEn: "Preference fixture",
      nameAr: "تفضيلات",
      role,
      locale: "en",
      theme: "SYSTEM",
      createdAt: before,
      updatedAt: before,
    },
  });
}
afterAll(() => database.$disconnect());

describe("preferences on rollback-only PostgreSQL fixtures", () => {
  test.each(["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const)(
    "allows %s to update their own preferences and preserves all other user fields",
    async (role) => {
      await isolated(async (transaction) => {
        const self = await createUser(transaction, role);
        const other = await transaction.user.create({
          data: {
            microsoftOid: "96739f13-66ee-4191-942b-f54fbf13ab52",
            email: "preferences-other@example.invalid",
            nameEn: "Other fixture",
            createdAt: before,
            updatedAt: before,
          },
        });
        await expect(
          updateOwnPreferences(
            transaction,
            self,
            { locale: "ar", theme: "DARK" },
            clock,
          ),
        ).resolves.toEqual({ locale: "ar", theme: "DARK" });
        const changed = await transaction.user.findUniqueOrThrow({
          where: { id: self.id },
        });
        expect(changed).toEqual({
          ...self,
          locale: "ar",
          theme: "DARK",
          updatedAt: clock.now(),
        });
        expect(
          await transaction.user.findUniqueOrThrow({ where: { id: other.id } }),
        ).toEqual(other);
        await updateOwnPreferences(
          transaction,
          self,
          { theme: "LIGHT" },
          clock,
        );
        expect(
          await transaction.user.findUniqueOrThrow({ where: { id: self.id } }),
        ).toEqual({
          ...self,
          locale: "ar",
          theme: "LIGHT",
          updatedAt: clock.now(),
        });
      });
    },
  );
  test("rejects a stale active actor after deactivation without changing preferences", async () => {
    await isolated(async (transaction) => {
      const self = await createUser(transaction);
      const deactivated = await transaction.user.update({
        where: { id: self.id },
        data: { active: false, updatedAt: before },
      });
      await expect(
        updateOwnPreferences(transaction, self, { locale: "ar" }, clock),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(
        await transaction.user.findUniqueOrThrow({ where: { id: self.id } }),
      ).toEqual(deactivated);
    });
  });
  test("rejects a missing target without creating a profile", async () => {
    await isolated(async (transaction) => {
      await expect(
        updateOwnPreferences(
          transaction,
          { id: "absent-preference-fixture", role: "ADMIN", active: true },
          { theme: "DARK" },
          clock,
        ),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(
        await transaction.user.findUnique({
          where: { id: "absent-preference-fixture" },
        }),
      ).toBeNull();
    });
  });
});

describe("account-wide Project view on rollback-only PostgreSQL fixtures", () => {
  test.each(["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const)(
    "defaults to List and only persists an active %s account's choice",
    async (role) => {
      await isolated(async (transaction) => {
        const self = await createUser(transaction, role);
        const other = await transaction.user.create({
          data: {
            microsoftOid: "96739f13-66ee-4191-942b-f54fbf13ab52",
            email: "preferences-other@example.invalid",
            nameEn: "Other fixture",
            createdAt: before,
            updatedAt: before,
          },
        });

        await expect(getOwnProjectView(transaction, self)).resolves.toEqual({
          projectView: "LIST",
        });
        await expect(
          updateOwnProjectView(
            transaction,
            self,
            { projectView: "BOARD" },
            clock,
          ),
        ).resolves.toEqual({ projectView: "BOARD" });
        expect(
          await transaction.user.findUniqueOrThrow({ where: { id: self.id } }),
        ).toEqual({ ...self, projectView: "BOARD", updatedAt: clock.now() });
        expect(
          await transaction.user.findUniqueOrThrow({ where: { id: other.id } }),
        ).toEqual(other);
        await expect(getOwnProjectView(transaction, other)).resolves.toEqual({
          projectView: "LIST",
        });

        await expect(
          updateOwnPreferences(transaction, self, { locale: "ar" }, clock),
        ).resolves.toEqual({ locale: "ar", theme: "SYSTEM" });
        await expect(getOwnProjectView(transaction, self)).resolves.toEqual({
          projectView: "BOARD",
        });
      });
    },
  );

  test("rejects stale sessions after deactivation on both reads and writes", async () => {
    await isolated(async (transaction) => {
      const self = await createUser(transaction);
      const deactivated = await transaction.user.update({
        where: { id: self.id },
        data: { active: false, updatedAt: before },
      });
      await expect(getOwnProjectView(transaction, self)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        updateOwnProjectView(
          transaction,
          self,
          { projectView: "BOARD" },
          clock,
        ),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(
        await transaction.user.findUniqueOrThrow({ where: { id: self.id } }),
      ).toEqual(deactivated);
    });
  });
});
