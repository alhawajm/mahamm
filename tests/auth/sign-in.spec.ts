import { PrismaPg } from "@prisma/adapter-pg";
import { expect, test, type APIRequestContext } from "@playwright/test";

import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import { PrismaClient } from "../../src/generated/prisma/client";

const origin = "http://localhost:3104";

function requireTestDatabase(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (!value)
    throw new Error("TEST_DATABASE_URL is required for auth HTTP tests.");
  try {
    const parsed = new URL(value);
    if (
      ["postgres:", "postgresql:"].includes(parsed.protocol) &&
      decodeURIComponent(parsed.pathname.slice(1)).endsWith("_test")
    )
      return value;
  } catch {
    // Never include connection strings in test configuration errors.
  }
  throw new Error(
    "Auth HTTP tests require a dedicated PostgreSQL database ending in _test.",
  );
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5_000,
  }),
  log: [],
  errorFormat: "minimal",
});

async function signIn(
  request: APIRequestContext,
  fields: Record<string, string>,
  invalidCsrf = false,
): Promise<URL> {
  const csrfResponse = await request.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf: unknown = await csrfResponse.json();
  if (
    !csrf ||
    typeof csrf !== "object" ||
    !("csrfToken" in csrf) ||
    typeof csrf.csrfToken !== "string" ||
    !csrf.csrfToken
  ) {
    throw new Error("The local auth CSRF endpoint did not return a token.");
  }

  const response = await request.post("/api/auth/callback/test-persona", {
    headers: { "X-Auth-Return-Redirect": "1", Origin: origin },
    form: {
      ...fields,
      csrfToken: invalidCsrf ? "invalid-csrf-token" : csrf.csrfToken,
      callbackUrl: origin,
    },
    maxRedirects: 0,
  });
  expect(response.status()).toBeLessThan(500);
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("url" in result) ||
    typeof result.url !== "string"
  ) {
    throw new Error(
      "The local auth callback did not return redirect metadata.",
    );
  }
  return new URL(result.url, origin);
}

async function sessionUser(request: APIRequestContext): Promise<unknown> {
  const response = await request.get("/api/auth/session");
  expect(response.status()).toBe(200);
  const result: unknown = await response.json();
  return result && typeof result === "object" && "user" in result
    ? result.user
    : undefined;
}

test.describe("development persona sign-in through the real Auth.js HTTP route", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    await seedDatabase(database);
  });

  test.afterAll(async () => {
    try {
      await seedDatabase(database);
    } finally {
      await database.$disconnect();
    }
  });

  test("signs in Ali and exposes the canonical application identity", async ({
    request,
  }) => {
    const providers = await request.get("/api/auth/providers");
    expect(providers.status()).toBe(200);
    const providerList: unknown = await providers.json();
    expect(Object.keys(providerList as object).sort()).toEqual([
      "personal-passkey",
      "test-persona",
    ]);

    const destination = await signIn(request, { persona: "ali" });
    expect(destination.origin).toBe(origin);
    expect(destination.searchParams.get("error")).toBeNull();
    expect(await sessionUser(request)).toMatchObject({
      id: SEED_IDS.users.ali,
      role: "MEMBER",
      locale: "en",
      theme: "SYSTEM",
      email: "ali@seed.mahamm.invalid",
    });
  });

  test("ignores forged role, application ID and profile fields", async ({
    request,
  }) => {
    const destination = await signIn(request, {
      persona: "ali",
      id: SEED_IDS.users.mohamed,
      userId: SEED_IDS.users.mohamed,
      role: "ADMIN",
      locale: "ar",
      theme: "DARK",
      email: "mohamed@seed.mahamm.invalid",
    });
    expect(destination.searchParams.get("error")).toBeNull();
    expect(await sessionUser(request)).toMatchObject({
      id: SEED_IDS.users.ali,
      role: "MEMBER",
      locale: "en",
      theme: "SYSTEM",
      email: "ali@seed.mahamm.invalid",
    });
  });

  for (const persona of ["administrator", "seed-user-mohamed", "ali\n"]) {
    test(
      "rejects invalid persona " + JSON.stringify(persona),
      async ({ request }) => {
        const destination = await signIn(request, { persona });
        expect(destination.searchParams.get("error")).toBe("CredentialsSignin");
        expect(await sessionUser(request)).toBeUndefined();
      },
    );
  }

  test("rejects a callback with an invalid CSRF token", async ({ request }) => {
    const destination = await signIn(request, { persona: "ali" }, true);
    expect(destination.searchParams.get("error")).toBe("MissingCSRF");
    expect(await sessionUser(request)).toBeUndefined();
  });

  test("refreshes role, language and theme from the database on the next request", async ({
    request,
  }) => {
    const previous = await database.user.findUniqueOrThrow({
      where: { id: SEED_IDS.users.ali },
      select: {
        role: true,
        locale: true,
        theme: true,
        active: true,
        updatedAt: true,
      },
    });
    await signIn(request, { persona: "ali" });
    expect(await sessionUser(request)).toMatchObject({
      id: SEED_IDS.users.ali,
      role: "MEMBER",
      locale: "en",
      theme: "SYSTEM",
    });
    try {
      await database.user.update({
        where: { id: SEED_IDS.users.ali },
        data: {
          role: "MANAGER",
          locale: "ar",
          theme: "DARK",
          updatedAt: previous.updatedAt,
        },
      });
      expect(await sessionUser(request)).toMatchObject({
        id: SEED_IDS.users.ali,
        role: "MANAGER",
        locale: "ar",
        theme: "DARK",
      });
    } finally {
      await database.user.update({
        where: { id: SEED_IDS.users.ali },
        data: previous,
      });
    }
    expect(await sessionUser(request)).toMatchObject({
      id: SEED_IDS.users.ali,
      role: previous.role,
      locale: previous.locale,
      theme: previous.theme,
    });
  });

  test("revokes an existing session when its account is deactivated", async ({
    request,
  }) => {
    const previous = await database.user.findUniqueOrThrow({
      where: { id: SEED_IDS.users.ali },
      select: { active: true, updatedAt: true },
    });
    await signIn(request, { persona: "ali" });
    expect(await sessionUser(request)).toMatchObject({
      id: SEED_IDS.users.ali,
    });
    try {
      await database.user.update({
        where: { id: SEED_IDS.users.ali },
        data: { active: false, updatedAt: previous.updatedAt },
      });
      expect(await sessionUser(request)).toBeUndefined();
      const destination = await signIn(request, { persona: "ali" });
      expect(destination.searchParams.get("error")).toBe("CredentialsSignin");
      expect(await sessionUser(request)).toBeUndefined();
    } finally {
      await database.user.update({
        where: { id: SEED_IDS.users.ali },
        data: previous,
      });
    }
  });
});
