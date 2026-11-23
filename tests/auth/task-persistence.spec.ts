import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";
import { seedDatabase } from "../../prisma/seed";
import { SEED_IDS } from "../../prisma/seed-data";
import { PrismaClient } from "../../src/generated/prisma/client";
import { systemClock } from "../../src/lib/clock";
import { taskDtoSchema } from "../../src/lib/tasks";
import { deleteTask } from "../../src/server/services/tasks";
import en from "../../messages/en.json" with { type: "json" };
import ar from "../../messages/ar.json" with { type: "json" };

const origin = "http://localhost:3104";
const prefix = `auth-task-persistence-${randomUUID()}`;
const futureDueDate = "2099-12-31";
type Locale = "en" | "ar";

function requireTestDatabase(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (value) {
    try {
      const url = new URL(value);
      if (
        ["postgres:", "postgresql:"].includes(url.protocol) &&
        decodeURIComponent(url.pathname.slice(1)).endsWith("_test")
      )
        return value;
    } catch {
      // Connection strings never appear in fixture configuration failures.
    }
  }
  throw new Error("Task HTTP tests require an explicit PostgreSQL _test URL.");
}

const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5_000,
  }),
  log: [],
  errorFormat: "minimal",
});
const clients: APIRequestContext[] = [];
let originalTaskCount = 0;

function owner() {
  const request = clients[0];
  if (!request) throw new Error("The task fixture session is unavailable.");
  return request;
}

async function signIn(request: APIRequestContext, persona: string) {
  const csrfResponse = await request.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf: unknown = await csrfResponse.json();
  if (
    !csrf ||
    typeof csrf !== "object" ||
    !("csrfToken" in csrf) ||
    typeof csrf.csrfToken !== "string" ||
    !csrf.csrfToken
  )
    throw new Error("The fixture CSRF endpoint did not return a token.");
  const response = await request.post("/api/auth/callback/test-persona", {
    headers: { Origin: origin, "X-Auth-Return-Redirect": "1" },
    form: { persona, csrfToken: csrf.csrfToken, callbackUrl: origin },
    maxRedirects: 0,
  });
  expect(response.status()).toBeLessThan(500);
  const metadata: unknown = await response.json();
  if (
    !metadata ||
    typeof metadata !== "object" ||
    !("url" in metadata) ||
    typeof metadata.url !== "string"
  )
    throw new Error("The fixture sign-in returned no destination.");
  const destination = new URL(metadata.url, origin);
  expect(destination.origin).toBe(origin);
  expect(destination.searchParams.get("error")).toBeNull();
}

function headers(locale: Locale = "en") {
  return { Origin: origin, "Accept-Language": locale };
}

async function create(data: Record<string, unknown>, locale: Locale = "en") {
  const response = await owner().post("/api/tasks", {
    headers: headers(locale),
    data,
  });
  expect(response.status()).toBe(201);
  expect(response.headers()["cache-control"]).toBe("no-store");
  return taskDtoSchema.parse(await response.json());
}

const messageKeys = {
  INVALID_INPUT: "invalidInput",
  UNAUTHENTICATED: "unauthenticated",
  FORBIDDEN: "forbidden",
  NOT_FOUND: "notFound",
} as const;

async function failure(
  response: APIResponse,
  status: number,
  code: keyof typeof messageKeys,
  locale: Locale = "en",
) {
  expect(response.status()).toBe(status);
  expect(response.headers()["cache-control"]).toBe("no-store");
  const result: unknown = await response.json();
  expect(result).toEqual({
    error: { code, messageKey: `TaskErrors.${messageKeys[code]}` },
  });
  expect(
    (locale === "ar" ? ar : en).TaskErrors[messageKeys[code]],
  ).toBeTruthy();
  return result;
}

test.describe("task persistence through real fixture sessions", () => {
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    await seedDatabase(database);
    originalTaskCount = await database.task.count();
  });
  test.beforeEach(async ({ playwright }) => {
    const request = await playwright.request.newContext({ baseURL: origin });
    clients.push(request);
    await signIn(request, "ali");
  });
  test.afterEach(async () => {
    let cleanupFailed = false;
    try {
      const owned = await database.task.findMany({
        where: { title: { startsWith: prefix } },
        select: { id: true, creatorId: true },
      });
      await database.notification.deleteMany({
        where: { taskId: { in: owned.map(({ id }) => id) } },
      });
      for (const task of owned) {
        try {
          const response = await owner().delete(`/api/tasks/${task.id}`, {
            headers: headers(),
          });
          if (response.status() !== 200)
            throw new Error("Task endpoint cleanup failed.");
        } catch {
          cleanupFailed = true;
          const creator = await database.user.findUniqueOrThrow({
            where: { id: task.creatorId },
            select: { id: true, role: true, active: true },
          });
          await deleteTask(database, creator, task.id, systemClock);
        }
      }
    } finally {
      // Failure recovery touches only this UUID-owned fixture prefix; audit rows survive.
      const remaining = await database.task.deleteMany({
        where: { title: { startsWith: prefix } },
      });
      cleanupFailed ||= remaining.count > 0;
      await Promise.all(clients.splice(0).map((request) => request.dispose()));
      expect(await database.task.count()).toBe(originalTaskCount);
    }
    expect(cleanupFailed, "Creator endpoint cleanup should succeed.").toBe(
      false,
    );
  });
  test.afterAll(async () => {
    await database.$disconnect();
  });

  for (const locale of ["en", "ar"] as const) {
    test(`${locale}: self create/edit/read/delete preserves audit and rejects forged fields`, async () => {
      const title = `${prefix}-${locale}-${locale === "ar" ? "تجهيز الملخّص" : "prepare the agenda"}`;
      const created = await create(
        { title, dueDate: futureDueDate, dueTime: "09:30" },
        locale,
      );
      expect(created).toMatchObject({
        title,
        ownerId: SEED_IDS.users.ali,
        creatorId: SEED_IDS.users.ali,
        requesterId: SEED_IDS.users.ali,
        acceptance: "ACCEPTED",
        status: "TODO",
        dueDate: futureDueDate,
        dueTime: "09:30",
      });
      for (const extra of [
        { actorId: SEED_IDS.users.mohamed },
        { creatorId: SEED_IDS.users.mohamed },
        { status: "DONE" },
        { acceptance: "ACCEPTED" },
      ]) {
        await failure(
          await owner().post("/api/tasks", {
            headers: headers(locale),
            data: { title, dueDate: futureDueDate, ...extra },
          }),
          400,
          "INVALID_INPUT",
          locale,
        );
        await failure(
          await owner().patch(`/api/tasks/${created.id}`, {
            headers: headers(locale),
            data: extra,
          }),
          400,
          "INVALID_INPUT",
          locale,
        );
      }
      const updatedTitle = `${title}-updated`;
      const update = await owner().patch(`/api/tasks/${created.id}`, {
        headers: headers(locale),
        data: { title: updatedTitle, priority: "HIGH", dueTime: "14:15" },
      });
      expect(update.status()).toBe(200);
      expect(update.headers()["cache-control"]).toBe("no-store");
      const updated = taskDtoSchema.parse(await update.json());
      expect(updated).toMatchObject({
        title: updatedTitle,
        priority: "HIGH",
        dueDate: futureDueDate,
        dueTime: "14:15",
        status: "TODO",
        creatorId: SEED_IDS.users.ali,
      });
      const read = await owner().get(`/api/tasks/${created.id}`, {
        headers: headers(locale),
      });
      expect(read.status()).toBe(200);
      expect(read.headers()["cache-control"]).toBe("no-store");
      expect(taskDtoSchema.parse(await read.json())).toEqual(updated);
      const before = await database.activity.findMany({
        where: { taskId: created.id },
        orderBy: { id: "asc" },
      });
      expect(before.map((activity) => activity.type)).toEqual(
        expect.arrayContaining(["CREATED", "UPDATED", "DUE_CHANGED"]),
      );
      const removed = await owner().delete(`/api/tasks/${created.id}`, {
        headers: headers(locale),
      });
      expect(removed.status()).toBe(200);
      expect(removed.headers()["cache-control"]).toBe("no-store");
      expect(await removed.json()).toEqual({ id: created.id });
      await failure(
        await owner().get(`/api/tasks/${created.id}`, {
          headers: headers(locale),
        }),
        404,
        "NOT_FOUND",
        locale,
      );
      const after = await database.activity.findMany({
        where: { taskId: created.id },
      });
      for (const activity of before)
        expect(after.find((item) => item.id === activity.id)).toEqual(activity);
      expect(after).toHaveLength(before.length + 1);
      expect(
        after.find((activity) => activity.type === "DELETED"),
      ).toMatchObject({ actorId: SEED_IDS.users.ali });
    });
  }

  test("ordinary member assignment is pending and direct assignment is forbidden", async ({
    playwright,
  }) => {
    const pending = await create({
      title: `${prefix}-request`,
      ownerId: SEED_IDS.users.sara,
    });
    expect(pending).toMatchObject({
      ownerId: SEED_IDS.users.sara,
      creatorId: SEED_IDS.users.ali,
      acceptance: "PENDING",
      dueDate: null,
    });
    await failure(
      await owner().post("/api/tasks", {
        headers: headers(),
        data: {
          title: `${prefix}-direct`,
          ownerId: SEED_IDS.users.sara,
          dueDate: futureDueDate,
          assignDirectly: true,
        },
      }),
      403,
      "FORBIDDEN",
    );
    const anonymous = await playwright.request.newContext({ baseURL: origin });
    clients.push(anonymous);
    await failure(
      await anonymous.get(`/api/tasks/${pending.id}`),
      401,
      "UNAUTHENTICATED",
    );
  });

  test("another member and admin get the same missing-task response for private reads and writes", async ({
    playwright,
  }) => {
    const privateTask = await create({
      title: `${prefix}-private`,
      dueDate: futureDueDate,
      isPrivate: true,
    });
    expect(privateTask).toMatchObject({
      isPrivate: true,
      ownerId: SEED_IDS.users.ali,
    });
    const missing = `${prefix}-missing`;
    for (const persona of ["sara", "mohamed"]) {
      const stranger = await playwright.request.newContext({ baseURL: origin });
      clients.push(stranger);
      await signIn(stranger, persona);
      for (const operation of ["get", "patch", "delete"] as const) {
        const options = {
          headers: headers("ar"),
          ...(operation === "patch"
            ? { data: { title: `${prefix}-forged` } }
            : {}),
        };
        const hidden = await failure(
          await stranger[operation](`/api/tasks/${privateTask.id}`, options),
          404,
          "NOT_FOUND",
          "ar",
        );
        const absent = await failure(
          await stranger[operation](`/api/tasks/${missing}`, options),
          404,
          "NOT_FOUND",
          "ar",
        );
        expect(hidden).toEqual(absent);
      }
    }
    const unchanged = await owner().get(`/api/tasks/${privateTask.id}`);
    expect(unchanged.status()).toBe(200);
    expect(taskDtoSchema.parse(await unchanged.json())).toEqual(privateTask);
  });
});
