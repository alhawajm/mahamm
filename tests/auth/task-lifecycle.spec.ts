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
import { Prisma, PrismaClient } from "../../src/generated/prisma/client";
import { systemClock } from "../../src/lib/clock";
import { taskDtoSchema } from "../../src/lib/tasks";
import { deleteTask } from "../../src/server/services/tasks";
import en from "../../messages/en.json" with { type: "json" };
import ar from "../../messages/ar.json" with { type: "json" };

const origin = "http://localhost:3104";
const prefix = `auth-task-lifecycle-${randomUUID()}`;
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
      /* Never include connection strings in failures. */
    }
  }
  throw new Error(
    "Lifecycle HTTP tests require an explicit PostgreSQL _test URL.",
  );
}
const database = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireTestDatabase(),
    connectionTimeoutMillis: 5000,
  }),
  log: [],
  errorFormat: "minimal",
});
const clients = new Map<string, APIRequestContext>();
const ownedIds = new Set<string>();
let originalTaskCount = 0;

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
function headers(locale: Locale) {
  return { Origin: origin, "Accept-Language": locale };
}
async function entity(response: APIResponse, status = 200) {
  expect(response.status()).toBe(status);
  expect(response.headers()["cache-control"]).toBe("no-store");
  return taskDtoSchema.parse(await response.json());
}
async function create(
  request: APIRequestContext,
  name: string,
  locale: Locale,
  extra: Record<string, unknown> = {},
) {
  const created = await entity(
    await request.post("/api/tasks", {
      headers: headers(locale),
      data: { title: `${prefix}-${name}`, dueDate: "2099-12-31", ...extra },
    }),
    201,
  );
  expect(created.title.startsWith(prefix)).toBe(true);
  expect(created.creatorId).toBe(SEED_IDS.users.ali);
  ownedIds.add(created.id);
  return created;
}
async function status(
  request: APIRequestContext,
  id: string,
  data: Record<string, unknown>,
  locale: Locale,
) {
  return entity(
    await request.post(`/api/tasks/${id}/status`, {
      headers: headers(locale),
      data,
    }),
  );
}
const messageKeys = {
  INVALID_INPUT: "invalidInput",
  UNAUTHENTICATED: "unauthenticated",
  FORBIDDEN: "forbidden",
  NOT_FOUND: "notFound",
  CONFLICT: "conflict",
  WIP_LIMIT: "wipLimit",
} as const;
async function failure(
  response: APIResponse,
  httpStatus: number,
  code: keyof typeof messageKeys,
  locale: Locale,
) {
  expect(response.status()).toBe(httpStatus);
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
async function withZeroWip(work: () => Promise<void>) {
  const key = "wip.softLimit";
  const original = await database.setting.findUnique({ where: { key } });
  try {
    await database.setting.upsert({
      where: { key },
      create: { key, value: 0 },
      update: { value: 0 },
    });
    await work();
  } finally {
    if (original) {
      const value = original.value === null ? Prisma.JsonNull : original.value;
      await database.setting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
    } else await database.setting.deleteMany({ where: { key } });
  }
}

test.describe("task lifecycle through real fixture sessions", () => {
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    await seedDatabase(database);
    originalTaskCount = await database.task.count();
  });
  test.beforeEach(async ({ playwright }) => {
    const owner = await playwright.request.newContext({ baseURL: origin });
    clients.set("ali", owner);
    await signIn(owner, "ali");
  });
  test.afterEach(async () => {
    let cleanupFailed = false;
    try {
      const owner = clients.get("ali");
      if (!owner) throw new Error("The owner fixture session is unavailable.");
      const owned = await database.task.findMany({
        where: {
          creatorId: SEED_IDS.users.ali,
          OR: [
            { id: { in: [...ownedIds] } },
            { title: { startsWith: prefix } },
          ],
        },
        select: { id: true, creatorId: true },
      });
      await database.notification.deleteMany({
        where: { taskId: { in: owned.map(({ id }) => id) } },
      });
      for (const task of owned) {
        try {
          const removed = await owner.delete(`/api/tasks/${task.id}`, {
            headers: headers("en"),
          });
          if (removed.status() !== 200)
            throw new Error("Lifecycle endpoint cleanup failed.");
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
      const remaining = await database.task.deleteMany({
        where: {
          creatorId: SEED_IDS.users.ali,
          OR: [
            { id: { in: [...ownedIds] } },
            { title: { startsWith: prefix } },
          ],
        },
      });
      cleanupFailed ||= remaining.count > 0;
      ownedIds.clear();
      await Promise.all(
        [...clients.values()].map((client) => client.dispose()),
      );
      clients.clear();
      expect(await database.task.count()).toBe(originalTaskCount);
    }
    expect(
      cleanupFailed,
      "Creator cleanup should succeed through the endpoint.",
    ).toBe(false);
  });
  test.afterAll(() => database.$disconnect());

  for (const locale of ["en", "ar"] as const) {
    test(`${locale}: selected-reviewer return/approval and reopen preserve task history`, async ({
      playwright,
    }) => {
      const owner = clients.get("ali");
      if (!owner) throw new Error("The owner fixture session is unavailable.");
      const reviewer = await playwright.request.newContext({ baseURL: origin });
      const admin = await playwright.request.newContext({ baseURL: origin });
      clients.set("sara", reviewer);
      clients.set("mohamed", admin);
      await signIn(reviewer, "sara");
      await signIn(admin, "mohamed");
      const task = await create(owner, `${locale}-review`, locale, {
        requesterId: SEED_IDS.users.sara,
      });
      const started = await status(
        owner,
        task.id,
        { action: "START", startAnyway: true },
        locale,
      );
      expect(typeof started.startedAt).toBe("string");
      const sent = await status(
        owner,
        task.id,
        { action: "SEND_FOR_REVIEW" },
        locale,
      );
      expect(sent).toMatchObject({
        status: "IN_REVIEW",
        reviewerId: SEED_IDS.users.sara,
      });
      await failure(
        await admin.post(`/api/tasks/${task.id}/status`, {
          headers: headers(locale),
          data: { action: "APPROVE" },
        }),
        403,
        "FORBIDDEN",
        locale,
      );
      await failure(
        await owner.post(`/api/tasks/${task.id}/status`, {
          headers: headers(locale),
          data: { action: "RETURN", comment: "Unselected actor." },
        }),
        403,
        "FORBIDDEN",
        locale,
      );
      await failure(
        await reviewer.post(`/api/tasks/${task.id}/status`, {
          headers: headers(locale),
          data: { action: "RETURN", comment: " " },
        }),
        400,
        "INVALID_INPUT",
        locale,
      );
      const comment =
        locale === "ar" ? "يرجى تعديل العنوان." : "Please adjust the heading.";
      const returned = await status(
        reviewer,
        task.id,
        { action: "RETURN", comment },
        locale,
      );
      expect(returned).toMatchObject({
        status: "IN_PROGRESS",
        startedAt: started.startedAt,
      });
      const comments = await database.comment.findMany({
        where: { taskId: task.id },
      });
      expect(comments).toMatchObject([
        { authorId: SEED_IDS.users.sara, body: comment },
      ]);
      expect(comments).toHaveLength(1);
      expect(
        await database.activity.findMany({
          where: { taskId: task.id, type: "COMMENTED" },
        }),
      ).toMatchObject([{ data: { commentId: comments[0].id } }]);
      await status(
        owner,
        task.id,
        { action: "SEND_FOR_REVIEW", reviewerId: SEED_IDS.users.sara },
        locale,
      );
      const completed = await status(
        reviewer,
        task.id,
        { action: "APPROVE" },
        locale,
      );
      expect(completed.status).toBe("DONE");
      expect(completed.completedAt).not.toBeNull();
      expect(completed.startedAt).toBe(started.startedAt);
      const reopened = await status(
        owner,
        task.id,
        { action: "REOPEN" },
        locale,
      );
      expect(reopened).toMatchObject({
        status: "TODO",
        completedAt: null,
        droppedAt: null,
        dropReason: null,
        startedAt: started.startedAt,
      });
      const reason = locale === "ar" ? "لم تعد مطلوبة." : "No longer needed.";
      expect(
        await status(owner, task.id, { action: "DROP", reason }, locale),
      ).toMatchObject({ status: "DROPPED", dropReason: reason });
    });

    test(`${locale}: block, WIP confirmation and request guards use real endpoints`, async ({
      playwright,
    }) => {
      const owner = clients.get("ali");
      if (!owner) throw new Error("The owner fixture session is unavailable.");
      const task = await create(owner, `${locale}-blocking`, locale);
      await failure(
        await owner.post(`/api/tasks/${task.id}/status`, {
          data: { action: "START", startAnyway: true },
        }),
        403,
        "FORBIDDEN",
        locale,
      );
      const anonymous = await playwright.request.newContext({
        baseURL: origin,
      });
      clients.set("anonymous", anonymous);
      await failure(
        await anonymous.post(`/api/tasks/${task.id}/status`, {
          headers: headers(locale),
          data: { action: "START" },
        }),
        401,
        "UNAUTHENTICATED",
        locale,
      );
      await failure(
        await owner.post(`/api/tasks/${task.id}/block`, {
          headers: headers(locale),
          data: { action: "BLOCK", reason: " " },
        }),
        400,
        "INVALID_INPUT",
        locale,
      );
      const reason =
        locale === "ar" ? "بانتظار الموافقة." : "Waiting for approval.";
      const blocked = await entity(
        await owner.post(`/api/tasks/${task.id}/block`, {
          headers: headers(locale),
          data: { action: "BLOCK", reason },
        }),
      );
      expect(blocked).toMatchObject({ isBlocked: true, blockedReason: reason });
      expect(blocked.blockedSince).not.toBeNull();
      await failure(
        await owner.post(`/api/tasks/${task.id}/block`, {
          headers: headers(locale),
          data: { action: "BLOCK", reason },
        }),
        409,
        "CONFLICT",
        locale,
      );
      expect(
        await entity(
          await owner.post(`/api/tasks/${task.id}/block`, {
            headers: headers(locale),
            data: { action: "UNBLOCK" },
          }),
        ),
      ).toMatchObject({
        isBlocked: false,
        blockedReason: null,
        blockedSince: null,
      });
      await withZeroWip(async () => {
        const auditCount = await database.activity.count({
          where: { taskId: task.id },
        });
        await failure(
          await owner.post(`/api/tasks/${task.id}/status`, {
            headers: headers(locale),
            data: { action: "START" },
          }),
          409,
          "WIP_LIMIT",
          locale,
        );
        expect(
          (await database.task.findUniqueOrThrow({ where: { id: task.id } }))
            .status,
        ).toBe("TODO");
        expect(
          await database.activity.count({ where: { taskId: task.id } }),
        ).toBe(auditCount);
        expect(
          (
            await status(
              owner,
              task.id,
              { action: "START", startAnyway: true },
              locale,
            )
          ).status,
        ).toBe("IN_PROGRESS");
      });
      await failure(
        await owner.post(`/api/tasks/${task.id}/status`, {
          headers: headers(locale),
          data: { action: "START", startAnyway: true },
        }),
        409,
        "CONFLICT",
        locale,
      );
    });

    test(`${locale}: private lifecycle actions stay hidden even from management`, async ({
      playwright,
    }) => {
      const owner = clients.get("ali");
      if (!owner) throw new Error("The owner fixture session is unavailable.");
      const task = await create(owner, `${locale}-private`, locale, {
        isPrivate: true,
      });
      await status(
        owner,
        task.id,
        { action: "START", startAnyway: true },
        locale,
      );
      await failure(
        await owner.post(`/api/tasks/${task.id}/status`, {
          headers: headers(locale),
          data: { action: "SEND_FOR_REVIEW", reviewerId: SEED_IDS.users.sara },
        }),
        400,
        "INVALID_INPUT",
        locale,
      );
      await status(
        owner,
        task.id,
        { action: "SEND_FOR_REVIEW", reviewerId: SEED_IDS.users.ali },
        locale,
      );
      for (const persona of ["sara", "mohamed"]) {
        const stranger = await playwright.request.newContext({
          baseURL: origin,
        });
        clients.set(persona, stranger);
        await signIn(stranger, persona);
        for (const endpoint of ["status", "block"] as const) {
          const data =
            endpoint === "status"
              ? { action: "APPROVE" }
              : { action: "BLOCK", reason: "Hidden request." };
          const hidden = await failure(
            await stranger.post(`/api/tasks/${task.id}/${endpoint}`, {
              headers: headers(locale),
              data,
            }),
            404,
            "NOT_FOUND",
            locale,
          );
          const missing = await failure(
            await stranger.post(`/api/tasks/${prefix}-missing/${endpoint}`, {
              headers: headers(locale),
              data,
            }),
            404,
            "NOT_FOUND",
            locale,
          );
          expect(hidden).toEqual(missing);
        }
      }
      expect(
        (await status(owner, task.id, { action: "APPROVE" }, locale)).status,
      ).toBe("DONE");
    });
  }
});
