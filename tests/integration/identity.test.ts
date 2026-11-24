import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { PrismaClient, type Prisma } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import {
  getActiveIdentity,
  resolveMicrosoftIdentity,
  type IdentityPolicy,
} from "../../src/server/auth/identity";

const tenantId = "f3467aa4-84f7-468d-a2a9-793b8b7050a9";
const oid = "bf35e430-4571-43c1-86ad-c004d89dcaf5";
const otherOid = "2188b9a4-1b3c-4597-9f15-fcd9ad76b813";
const reference = new Date("2026-10-28T07:00:00.000Z");
const clock = fixedClock(reference);
const profile = {
  iss: `https://login.microsoftonline.com/${tenantId}/v2.0`,
  tid: tenantId,
  oid,
  acct: 0,
  email: "member@identity.example",
  name: "Identity fixture",
};
const policy: IdentityPolicy = {
  tenantId,
  adminEmails: new Set(),
  adminOids: new Set(),
};

function requireTestDatabaseUrl(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (!value)
    throw new Error(
      "TEST_DATABASE_URL is required for identity integration tests.",
    );
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL URL.");
  }
  if (
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    !decodeURIComponent(parsed.pathname.slice(1)).endsWith("_test")
  )
    throw new Error(
      "Identity integration tests require a dedicated PostgreSQL database ending in _test.",
    );
  return value;
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabaseUrl(),
    connectionTimeoutMillis: 5_000,
  }),
});

class RollbackFixture extends Error {}

// Connect during setup so rule-test deadlines do not include cold client startup.
beforeAll(async () => {
  await database.$queryRaw`SELECT 1`;
}, 30_000);

async function isolated(
  work: (transaction: Prisma.TransactionClient) => Promise<void>,
): Promise<void> {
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

async function createExisting(
  transaction: Prisma.TransactionClient,
  active = true,
) {
  return transaction.user.create({
    data: {
      microsoftOid: oid,
      email: "existing@identity.example",
      nameEn: "Local profile",
      nameAr: "اسم محلي",
      role: "MANAGER",
      locale: "ar",
      theme: "DARK",
      active,
      createdAt: reference,
      updatedAt: reference,
    },
  });
}

afterAll(async () => database.$disconnect());

describe("Microsoft identity persistence on isolated PostgreSQL transactions", () => {
  test("keeps a new work identity separate from a personal account at the contact address", async () => {
    await isolated(async (transaction) => {
      const personal = await transaction.user.create({
        data: { email: profile.email, nameEn: "Personal fixture" },
      });
      const workEmail = "p1-12-work-contact-fixture@raedat.online";
      const employee = await resolveMicrosoftIdentity(
        transaction,
        { ...profile, preferred_username: workEmail.toUpperCase() },
        policy,
        clock,
      );
      expect(employee).toMatchObject({ email: workEmail, role: "MEMBER" });
      expect(employee?.id).not.toBe(personal.id);
      expect(
        await transaction.user.findUnique({ where: { id: personal.id } }),
      ).toEqual(personal);
      expect(
        await transaction.user.findUnique({
          where: { microsoftOid: oid },
          select: { id: true },
        }),
      ).toEqual({ id: employee?.id });
    });
  });

  test("uses validated device defaults only on first account creation", async () => {
    await isolated(async (transaction) => {
      const identity = await resolveMicrosoftIdentity(
        transaction,
        profile,
        policy,
        clock,
        { locale: "ar", theme: "DARK" },
      );
      expect(identity).toMatchObject({
        locale: "ar",
        theme: "DARK",
        role: "MEMBER",
      });
      const created = await transaction.user.findUniqueOrThrow({
        where: { microsoftOid: oid },
      });
      expect(created.onboardedAt).toBeNull();
      const later = fixedClock(new Date("2026-10-29T07:00:00.000Z"));
      expect(
        await resolveMicrosoftIdentity(transaction, profile, policy, later, {
          locale: "en",
          theme: "LIGHT",
        }),
      ).toEqual(identity);
      expect(
        await transaction.user.findUniqueOrThrow({
          where: { microsoftOid: oid },
        }),
      ).toEqual(created);
    });
  });

  test("preserves an existing app-controlled profile and completion marker despite different device defaults", async () => {
    await isolated(async (transaction) => {
      const existing = await createExisting(transaction);
      await transaction.user.update({
        where: { id: existing.id },
        data: { onboardedAt: reference, updatedAt: reference },
      });
      const before = await transaction.user.findUniqueOrThrow({
        where: { id: existing.id },
      });
      await resolveMicrosoftIdentity(transaction, profile, policy, clock, {
        locale: "en",
        theme: "LIGHT",
      });
      expect(
        await transaction.user.findUniqueOrThrow({
          where: { id: existing.id },
        }),
      ).toEqual(before);
    });
  });

  test.each([
    null,
    { ...profile, iss: undefined },
    { ...profile, iss: `https://login.microsoftonline.com/${otherOid}/v2.0` },
    { ...profile, iss: "https://login.microsoftonline.com/common/v2.0" },
    { ...profile, tid: otherOid },
    { ...profile, tid: undefined },
    { ...profile, tid: "common" },
    { ...profile, oid: undefined },
    { ...profile, oid: "not-an-object-id" },
    { ...profile, oid: profile.oid + "\n" },
    { ...profile, oid: profile.oid + "\r\n" },
    { ...profile, acct: undefined },
    { ...profile, acct: 1 },
    { ...profile, acct: "1" },
    { ...profile, acct: true },
  ])(
    "rejects invalid tenant/object/member claims without writes: %j",
    async (claims) => {
      await isolated(async (transaction) => {
        const before = await transaction.user.count();
        expect(
          await resolveMicrosoftIdentity(transaction, claims, policy, clock),
        ).toBeNull();
        expect(await transaction.user.count()).toBe(before);
      });
    },
  );

  test("rejects invalid tenant configuration and missing contact data without writes", async () => {
    await isolated(async (transaction) => {
      const before = await transaction.user.count();
      expect(
        await resolveMicrosoftIdentity(
          transaction,
          profile,
          { ...policy, tenantId: "organizations" },
          clock,
        ),
      ).toBeNull();
      expect(
        await resolveMicrosoftIdentity(
          transaction,
          { ...profile, email: "invalid", preferred_username: undefined },
          policy,
          clock,
        ),
      ).toBeNull();
      expect(await transaction.user.count()).toBe(before);
    });
  });

  test.each([0, "0"])(
    "creates a member from verified member claim %j with explicit clock timestamps",
    async (acct) => {
      await isolated(async (transaction) => {
        const identity = await resolveMicrosoftIdentity(
          transaction,
          { ...profile, acct },
          policy,
          clock,
        );
        expect(identity).toMatchObject({
          email: profile.email,
          nameEn: profile.name,
          role: "MEMBER",
          active: true,
          locale: "en",
          theme: "SYSTEM",
        });
        const stored = await transaction.user.findUniqueOrThrow({
          where: { microsoftOid: oid },
        });
        expect(stored.id).toBe(identity?.id);
        expect(stored.createdAt).toEqual(reference);
        expect(stored.updatedAt).toEqual(reference);
      });
    },
  );

  test("normalizes object/tenant/email configuration and requires both bootstrap allowlists", async () => {
    await isolated(async (transaction) => {
      const identity = await resolveMicrosoftIdentity(
        transaction,
        {
          ...profile,
          tid: tenantId.toUpperCase(),
          oid: oid.toUpperCase(),
          email: " Admin@Identity.Example ",
        },
        {
          tenantId: ` ${tenantId.toUpperCase()} `,
          adminEmails: new Set([" ADMIN@IDENTITY.EXAMPLE "]),
          adminOids: new Set([` ${oid.toUpperCase()} `]),
        },
        clock,
      );
      expect(identity?.role).toBe("ADMIN");
      expect(identity?.email).toBe("admin@identity.example");
      const stored = await transaction.user.findUniqueOrThrow({
        where: { microsoftOid: oid },
      });
      expect(stored.microsoftOid).toBe(oid);
    });
  });

  test.each(["email-only", "oid-only"])(
    "does not bootstrap admin from %s approval",
    async (approval) => {
      await isolated(async (transaction) => {
        const identity = await resolveMicrosoftIdentity(
          transaction,
          profile,
          {
            tenantId,
            adminEmails: new Set(
              approval === "email-only" ? [profile.email] : [],
            ),
            adminOids: new Set(approval === "oid-only" ? [oid] : []),
          },
          clock,
        );
        expect(identity?.role).toBe("MEMBER");
      });
    },
  );

  test("uses a valid signed preferred_username for contact and falls back to it for the display name", async () => {
    await isolated(async (transaction) => {
      const identity = await resolveMicrosoftIdentity(
        transaction,
        {
          ...profile,
          email: null,
          preferred_username: " Contact@Identity.Example ",
          name: " ",
        },
        policy,
        clock,
      );
      expect(identity).toMatchObject({
        email: "contact@identity.example",
        nameEn: "contact@identity.example",
      });
    });
  });

  test("keys repeat sign-ins by oid and preserves local roles/preferences/profile without rewrites", async () => {
    await isolated(async (transaction) => {
      const existing = await createExisting(transaction);
      const identity = await resolveMicrosoftIdentity(
        transaction,
        profile,
        {
          tenantId,
          adminEmails: new Set([profile.email]),
          adminOids: new Set([oid]),
        },
        fixedClock(new Date("2026-10-29T07:00:00.000Z")),
      );
      expect(identity).toMatchObject({
        id: existing.id,
        role: "MANAGER",
        locale: "ar",
        theme: "DARK",
        nameEn: existing.nameEn,
        nameAr: existing.nameAr,
        email: existing.email,
      });
      expect(
        await transaction.user.findUniqueOrThrow({
          where: { id: existing.id },
        }),
      ).toEqual(existing);
    });
  });

  test("blocks inactive identities before any profile or timestamp rewrite", async () => {
    await isolated(async (transaction) => {
      const existing = await createExisting(transaction, false);
      expect(
        await resolveMicrosoftIdentity(
          transaction,
          profile,
          policy,
          fixedClock(new Date("2026-10-29T07:00:00.000Z")),
        ),
      ).toBeNull();
      expect(
        await transaction.user.findUniqueOrThrow({
          where: { id: existing.id },
        }),
      ).toEqual(existing);
    });
  });

  test("fails closed on a unique email collision instead of linking a different oid", async () => {
    await isolated(async (transaction) => {
      const existing = await createExisting(transaction);
      const before = await transaction.user.count();
      expect(
        await resolveMicrosoftIdentity(
          transaction,
          { ...profile, oid: otherOid, email: existing.email },
          policy,
          clock,
        ),
      ).toBeNull();
      expect(await transaction.user.count()).toBe(before);
      expect(
        await transaction.user.findUniqueOrThrow({
          where: { id: existing.id },
        }),
      ).toEqual(existing);
      expect(
        await transaction.user.findUnique({
          where: { microsoftOid: otherOid },
        }),
      ).toBeNull();
    });
  });

  test("is idempotent for overlapping first sign-ins without aborting the outer transaction", async () => {
    await isolated(async (transaction) => {
      const identities = await Promise.all([
        resolveMicrosoftIdentity(transaction, profile, policy, clock),
        resolveMicrosoftIdentity(transaction, profile, policy, clock),
      ]);
      expect(identities[0]?.id).toBeTruthy();
      expect(identities[0]?.id).toBe(identities[1]?.id);
      expect(
        await transaction.user.count({ where: { microsoftOid: oid } }),
      ).toBe(1);
    });
  });

  test("reads current role/locale/theme every request and blocks a subsequently deactivated user", async () => {
    await isolated(async (transaction) => {
      const existing = await createExisting(transaction);
      expect(await getActiveIdentity(transaction, existing.id)).toMatchObject({
        role: "MANAGER",
        locale: "ar",
        theme: "DARK",
      });
      await transaction.user.update({
        where: { id: existing.id },
        data: {
          role: "MEMBER",
          locale: "en",
          theme: "LIGHT",
          updatedAt: reference,
        },
      });
      expect(await getActiveIdentity(transaction, existing.id)).toMatchObject({
        role: "MEMBER",
        locale: "en",
        theme: "LIGHT",
      });
      await transaction.user.update({
        where: { id: existing.id },
        data: { active: false, updatedAt: reference },
      });
      expect(await getActiveIdentity(transaction, existing.id)).toBeNull();
      expect(
        await getActiveIdentity(transaction, "missing-identity-fixture"),
      ).toBeNull();
      expect(await getActiveIdentity(transaction, " ")).toBeNull();
    });
  });

  test("rejects an invalid injected creation clock without writing", async () => {
    await isolated(async (transaction) => {
      const before = await transaction.user.count();
      await expect(
        resolveMicrosoftIdentity(transaction, profile, policy, {
          now: () => new Date(Number.NaN),
        }),
      ).rejects.toThrow(RangeError);
      expect(await transaction.user.count()).toBe(before);
    });
  });
});
