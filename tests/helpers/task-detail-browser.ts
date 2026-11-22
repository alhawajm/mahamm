import { PrismaPg } from "@prisma/adapter-pg";
import type { APIRequestContext } from "@playwright/test";
import type { SEED_IDS } from "../../prisma/seed-data";
import { PrismaClient } from "../../src/generated/prisma/client";

export const fixtureOrigin = "http://localhost:3104";

export function browserTaskDatabase(journey: string) {
  const connectionString = process.env.TEST_DATABASE_URL;
  try {
    if (!connectionString) throw new Error();
    const url = new URL(connectionString);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
    )
      throw new Error();
  } catch {
    throw new Error(
      `${journey} requires a dedicated PostgreSQL _test database.`,
    );
  }
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5_000 }),
    log: [],
    errorFormat: "minimal",
  });
}

export async function signInTaskPersona(
  request: APIRequestContext,
  persona: keyof typeof SEED_IDS.users,
) {
  try {
    const response = await request.get("/api/auth/csrf");
    if (response.status() !== 200) throw new Error();
    const csrf: unknown = await response.json();
    if (
      !csrf ||
      typeof csrf !== "object" ||
      !("csrfToken" in csrf) ||
      typeof csrf.csrfToken !== "string" ||
      !csrf.csrfToken
    )
      throw new Error();
    const callback = await request.post("/api/auth/callback/test-persona", {
      headers: { Origin: fixtureOrigin, "X-Auth-Return-Redirect": "1" },
      form: { persona, csrfToken: csrf.csrfToken, callbackUrl: fixtureOrigin },
      maxRedirects: 0,
    });
    if (callback.status() >= 500) throw new Error();
    const result: unknown = await callback.json();
    if (
      !result ||
      typeof result !== "object" ||
      !("url" in result) ||
      typeof result.url !== "string"
    )
      throw new Error();
    const destination = new URL(result.url, fixtureOrigin);
    if (
      destination.origin !== fixtureOrigin ||
      destination.searchParams.has("error")
    )
      throw new Error();
  } catch {
    // Transport errors can include CSRF values and session headers.
    throw new Error("The isolated task test persona could not sign in.");
  }
}
