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
import { parseCapture } from "../../src/lib/capture";
import { fixedClock, systemClock } from "../../src/lib/clock";
import {
  projectDetailDtoSchema,
  projectDtoSchema,
  projectListDtoSchema,
} from "../../src/lib/projects";
import { taskDtoSchema } from "../../src/lib/tasks";
import { todayInBusinessTz } from "../../src/lib/time";
import { deleteProject } from "../../src/server/services/projects";
import { deleteTask } from "../../src/server/services/tasks";
import en from "../../messages/en.json" with { type: "json" };
import ar from "../../messages/ar.json" with { type: "json" };

const origin = "http://localhost:3104";
const prefix = `auth-project-${randomUUID()}`;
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
      // Fixture configuration failures never include connection strings.
    }
  }
  throw new Error(
    "Project HTTP tests require an explicit PostgreSQL _test URL.",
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
const clients: APIRequestContext[] = [];
const projectIds = new Set<string>();
const taskIds = new Set<string>();
let originalTaskCount = 0;
let originalProjectCount = 0;

function owner() {
  const request = clients[0];
  if (!request) throw new Error("The project owner fixture is unavailable.");
  return request;
}
function headers(locale: Locale) {
  return { Origin: origin, "Accept-Language": locale };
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
async function json(response: APIResponse, status = 200): Promise<unknown> {
  expect(response.status()).toBe(status);
  expect(response.headers()["cache-control"]).toBe("no-store");
  return response.json();
}
async function project(response: APIResponse, status = 200) {
  return projectDtoSchema.parse(await json(response, status));
}
async function createProject(name: string, locale: Locale) {
  const created = await project(
    await owner().post("/api/projects", {
      headers: headers(locale),
      data: { name: `${prefix}-${locale}-${name}` },
    }),
    201,
  );
  projectIds.add(created.id);
  expect(created.owner.id).toBe(SEED_IDS.users.ali);
  return created;
}
async function createTask(
  request: APIRequestContext,
  projectId: string,
  name: string,
  locale: Locale,
  extra: Record<string, unknown> = {},
) {
  const created = taskDtoSchema.parse(
    await json(
      await request.post("/api/tasks", {
        headers: headers(locale),
        data: {
          title: `${prefix}-${locale}-${name}`,
          projectId,
          dueDate: "2099-12-31",
          ...extra,
        },
      }),
      201,
    ),
  );
  taskIds.add(created.id);
  return created;
}
const messageKeys = {
  INVALID_INPUT: "invalidInput",
  UNAUTHENTICATED: "unauthenticated",
  FORBIDDEN: "forbidden",
  NOT_FOUND: "notFound",
  CONFLICT: "conflict",
} as const;
async function failure(
  response: APIResponse,
  status: number,
  code: keyof typeof messageKeys,
  locale: Locale,
  domain: "ProjectErrors" | "TaskErrors" = "ProjectErrors",
) {
  const value = await json(response, status);
  expect(value).toEqual({
    error: { code, messageKey: `${domain}.${messageKeys[code]}` },
  });
  expect((locale === "ar" ? ar : en)[domain][messageKeys[code]]).toBeTruthy();
  return value;
}
async function archive(projectId: string, archived: boolean, locale: Locale) {
  return project(
    await owner().post(`/api/projects/${projectId}/archive`, {
      headers: headers(locale),
      data: { archived },
    }),
  );
}
async function pin(projectId: string, pinned: boolean, locale: Locale) {
  return project(
    await owner().post(`/api/projects/${projectId}/pin`, {
      headers: headers(locale),
      data: { pinned },
    }),
  );
}

test.describe("projects through real fixture sessions", () => {
  test.describe.configure({ mode: "serial" });
  test.beforeAll(async () => {
    await seedDatabase(database);
    originalTaskCount = await database.task.count();
    originalProjectCount = await database.project.count();
  });
  test.beforeEach(async ({ playwright }) => {
    const request = await playwright.request.newContext({ baseURL: origin });
    clients.push(request);
    await signIn(request, "ali");
  });
  test.afterEach(async () => {
    let cleanupFailed = false;
    try {
      const tasks = await database.task.findMany({
        where: {
          creatorId: { in: [SEED_IDS.users.ali, SEED_IDS.users.sara] },
          OR: [{ id: { in: [...taskIds] } }, { title: { startsWith: prefix } }],
        },
        select: { id: true, creatorId: true, createdAt: true },
      });
      for (const task of tasks) {
        const actor = await database.user.findUniqueOrThrow({
          where: { id: task.creatorId },
          select: { id: true, role: true, active: true },
        });
        await deleteTask(database, actor, task.id, fixedClock(task.createdAt));
      }
      const projects = await database.project.findMany({
        where: {
          ownerId: SEED_IDS.users.ali,
          OR: [
            { id: { in: [...projectIds] } },
            { name: { startsWith: prefix } },
          ],
        },
        select: { id: true, ownerId: true },
      });
      const actor = await database.user.findUniqueOrThrow({
        where: { id: SEED_IDS.users.ali },
        select: { id: true, role: true, active: true },
      });
      for (const item of projects)
        await deleteProject(database, actor, item.id, systemClock);
    } catch {
      cleanupFailed = true;
    } finally {
      // Failure recovery is restricted to this run's UUID-owned fixtures; audit survives.
      const tasks = await database.task.deleteMany({
        where: {
          creatorId: { in: [SEED_IDS.users.ali, SEED_IDS.users.sara] },
          title: { startsWith: prefix },
        },
      });
      const projects = await database.project.deleteMany({
        where: { ownerId: SEED_IDS.users.ali, name: { startsWith: prefix } },
      });
      cleanupFailed ||= tasks.count > 0 || projects.count > 0;
      taskIds.clear();
      projectIds.clear();
      await Promise.all(clients.splice(0).map((request) => request.dispose()));
      expect(await database.task.count()).toBe(originalTaskCount);
      expect(await database.project.count()).toBe(originalProjectCount);
    }
    expect(cleanupFailed, "Project fixture cleanup should use services.").toBe(
      false,
    );
  });
  test.afterAll(async () => {
    await database.$disconnect();
  });

  for (const locale of ["en", "ar"] as const) {
    test(`${locale}: metadata, filters, personal pins and empty deletion preserve audit`, async ({
      playwright,
    }) => {
      const created = await createProject("metadata", locale);
      expect(created).toMatchObject({
        type: "STANDARD",
        eventDate: null,
        status: "ACTIVE",
        pinned: false,
        metrics: { done: 0, total: 0, open: 0, progress: 0 },
        permissions: { edit: true, archive: true, delete: true },
      });
      const departmentIds = [
        SEED_IDS.departments.technology,
        SEED_IDS.departments.marketing,
      ];
      const updated = await project(
        await owner().patch(`/api/projects/${created.id}`, {
          headers: headers(locale),
          data: {
            name: `${created.name}-${locale === "ar" ? "محدّث" : "updated"}`,
            description:
              locale === "ar" ? "وصف المشروع" : "Project description",
            type: "EVENT",
            eventDate: "2099-12-29",
            departmentIds,
          },
        }),
      );
      expect(updated).toMatchObject({ type: "EVENT", eventDate: "2099-12-29" });
      const beforeNoop = await database.activity.count({
        where: { projectId: created.id },
      });
      const unchanged = await project(
        await owner().patch(`/api/projects/${created.id}`, {
          headers: headers(locale),
          data: { departmentIds: [...departmentIds].reverse() },
        }),
      );
      expect(unchanged.updatedAt).toBe(updated.updatedAt);
      expect(
        await database.activity.count({ where: { projectId: created.id } }),
      ).toBe(beforeNoop);
      const query = new URLSearchParams({
        departmentId: SEED_IDS.departments.technology,
        type: "EVENT",
        mine: "true",
      });
      const listed = projectListDtoSchema.parse(
        await json(
          await owner().get(`/api/projects?${query}`, {
            headers: headers(locale),
          }),
        ),
      );
      expect(listed.projects.find((item) => item.id === created.id)).toEqual(
        updated,
      );
      expect((await pin(created.id, true, locale)).pinned).toBe(true);
      expect((await pin(created.id, true, locale)).pinned).toBe(true);
      expect(
        await database.projectPin.count({ where: { projectId: created.id } }),
      ).toBe(1);
      const other = await playwright.request.newContext({ baseURL: origin });
      clients.push(other);
      await signIn(other, "sara");
      const otherView = projectDetailDtoSchema.parse(
        await json(
          await other.get(`/api/projects/${created.id}`, {
            headers: headers(locale),
          }),
        ),
      );
      expect(otherView.pinned).toBe(false);
      const archived = await archive(created.id, true, locale);
      expect(archived).toMatchObject({ status: "ARCHIVED", pinned: true });
      expect((await archive(created.id, true, locale)).updatedAt).toBe(
        archived.updatedAt,
      );
      expect(await archive(created.id, false, locale)).toMatchObject({
        status: "ACTIVE",
        pinned: true,
      });
      expect((await pin(created.id, false, locale)).pinned).toBe(false);
      const before = await database.activity.findMany({
        where: { projectId: created.id },
      });
      expect(before.map((item) => item.type).sort()).toEqual(
        [
          "PROJECT_CREATED",
          "PROJECT_UPDATED",
          "PROJECT_ARCHIVED",
          "PROJECT_RESTORED",
        ].sort(),
      );
      expect(
        await json(
          await owner().delete(`/api/projects/${created.id}`, {
            headers: headers(locale),
          }),
        ),
      ).toEqual({ id: created.id });
      const after = await database.activity.findMany({
        where: { projectId: created.id },
      });
      for (const item of before)
        expect(after.find((entry) => entry.id === item.id)).toEqual(item);
      expect(after).toHaveLength(before.length + 1);
      expect(
        after.find((item) => item.type === "PROJECT_DELETED"),
      ).toMatchObject({
        actorId: SEED_IDS.users.ali,
        data: { fields: [] },
      });
      expect(JSON.stringify(after)).not.toContain(updated.name);
      expect(JSON.stringify(after)).not.toContain(updated.description);
      await failure(
        await owner().get(`/api/projects/${created.id}`),
        404,
        "NOT_FOUND",
        locale,
      );
      const anonymous = await playwright.request.newContext({
        baseURL: origin,
      });
      clients.push(anonymous);
      await failure(
        await anonymous.get("/api/projects"),
        401,
        "UNAUTHENTICATED",
        locale,
      );
    });

    test(`${locale}: permissions and accepted work keep private metrics and people hidden`, async ({
      playwright,
    }) => {
      const created = await createProject("privacy", locale);
      const sara = await playwright.request.newContext({ baseURL: origin });
      const manager = await playwright.request.newContext({ baseURL: origin });
      clients.push(sara, manager);
      await signIn(sara, "sara");
      await signIn(manager, "mohamed");
      for (const response of [
        await sara.patch(`/api/projects/${created.id}`, {
          headers: headers(locale),
          data: { description: "forged" },
        }),
        await sara.post(`/api/projects/${created.id}/archive`, {
          headers: headers(locale),
          data: { archived: true },
        }),
        await sara.delete(`/api/projects/${created.id}`, {
          headers: headers(locale),
        }),
      ])
        await failure(response, 403, "FORBIDDEN", locale);
      const managed = await project(
        await manager.patch(`/api/projects/${created.id}`, {
          headers: headers(locale),
          data: { description: "Managed project" },
        }),
      );
      expect(managed.description).toBe("Managed project");
      const visible = await createTask(owner(), created.id, "visible", locale);
      const hidden = await createTask(sara, created.id, "private", locale, {
        isPrivate: true,
        dueDate: "2000-01-02",
        description: `${prefix}-secret-description`,
      });
      const pending = await createTask(owner(), created.id, "pending", locale, {
        ownerId: SEED_IDS.users.noor,
      });
      const declined = await createTask(
        owner(),
        created.id,
        "declined",
        locale,
        { ownerId: SEED_IDS.users.omar },
      );
      expect(pending.acceptance).toBe("PENDING");
      // Later helper/Inbox APIs are not part of P1-02a; only this UUID's tasks are fixtures.
      await database.taskHelper.createMany({
        data: [
          { taskId: visible.id, userId: SEED_IDS.users.layla },
          { taskId: hidden.id, userId: SEED_IDS.users.huda },
          { taskId: pending.id, userId: SEED_IDS.users.noor },
          { taskId: declined.id, userId: SEED_IDS.users.omar },
        ],
      });
      await database.task.update({
        where: { id: declined.id },
        data: { acceptance: "DECLINED" },
      });
      for (const request of [owner(), manager]) {
        const detail = projectDetailDtoSchema.parse(
          await json(
            await request.get(`/api/projects/${created.id}`, {
              headers: headers(locale),
            }),
          ),
        );
        expect(detail.tasks.map((item) => item.id)).toEqual([visible.id]);
        expect(detail.people.map((item) => item.id).sort()).toEqual(
          [SEED_IDS.users.ali, SEED_IDS.users.layla].sort(),
        );
        expect(detail.metrics).toMatchObject({
          done: 0,
          total: 1,
          open: 1,
          progress: 0,
          health: { status: "ON_TRACK", count: 0 },
        });
        const serialized = JSON.stringify(detail);
        for (const omitted of [hidden, pending, declined]) {
          expect(serialized).not.toContain(omitted.id);
          expect(serialized).not.toContain(omitted.title);
        }
        expect(serialized).not.toContain(`${prefix}-secret-description`);
        const list = projectListDtoSchema.parse(
          await json(await request.get("/api/projects")),
        );
        expect(
          list.projects.find((item) => item.id === created.id)?.metrics,
        ).toEqual(detail.metrics);
      }
      const personal = projectDetailDtoSchema.parse(
        await json(
          await sara.get(`/api/projects/${created.id}`, {
            headers: headers(locale),
          }),
        ),
      );
      expect(personal.tasks.map((item) => item.id).sort()).toEqual(
        [visible.id, hidden.id].sort(),
      );
      expect(personal.people.map((item) => item.id)).toEqual(
        expect.arrayContaining([SEED_IDS.users.sara, SEED_IDS.users.huda]),
      );
      expect(personal.metrics).toMatchObject({
        total: 2,
        open: 2,
        health: { status: "OFF_TRACK", reason: "ESCALATED", count: 1 },
      });
      const filtered = projectDetailDtoSchema.parse(
        await json(
          await owner().get(
            `/api/projects/${created.id}?ownerId=${SEED_IDS.users.sara}`,
            { headers: headers(locale) },
          ),
        ),
      );
      expect(filtered.tasks).toEqual([]);
      expect(filtered.metrics.total).toBe(1);
      expect(filtered.people.map((item) => item.id).sort()).toEqual(
        [SEED_IDS.users.ali, SEED_IDS.users.layla].sort(),
      );
    });

    test(`${locale}: parsed project links survive archive while nonempty deletion is refused`, async () => {
      const created = await createProject("capture", locale);
      const now = systemClock.now();
      const parsed = parseCapture(
        `${prefix}-${locale}-linked #${created.name}`,
        {
          now,
          today: todayInBusinessTz(now),
          currentUserId: SEED_IDS.users.ali,
          users: [],
          projects: [created],
          holidays: new Set(),
          locale,
        },
      );
      expect(parsed.needsResolution).toBe(false);
      expect(parsed.projectId).toBe(created.id);
      const task = await createTask(owner(), created.id, "linked", locale, {
        title: parsed.title,
        projectId: parsed.projectId,
        ownerId: parsed.ownerId,
        dueDate: "2099-12-31",
        priority: parsed.priority,
      });
      expect(task).toMatchObject({
        projectId: created.id,
        title: parsed.title,
        acceptance: "ACCEPTED",
      });
      await pin(created.id, true, locale);
      const before = await database.activity.findMany({
        where: { OR: [{ projectId: created.id }, { taskId: task.id }] },
      });
      const taskBefore = await database.task.findUniqueOrThrow({
        where: { id: task.id },
      });
      await failure(
        await owner().delete(`/api/projects/${created.id}`, {
          headers: headers(locale),
        }),
        409,
        "CONFLICT",
        locale,
      );
      expect(
        await database.task.findUniqueOrThrow({ where: { id: task.id } }),
      ).toEqual(taskBefore);
      expect(
        await database.activity.findMany({
          where: { OR: [{ projectId: created.id }, { taskId: task.id }] },
        }),
      ).toEqual(before);
      const archived = await archive(created.id, true, locale);
      expect(archived).toMatchObject({ status: "ARCHIVED", pinned: true });
      expect(
        await database.task.findUniqueOrThrow({ where: { id: task.id } }),
      ).toEqual(taskBefore);
      await failure(
        await owner().post("/api/tasks", {
          headers: headers(locale),
          data: {
            title: `${prefix}-archived-link`,
            projectId: created.id,
            dueDate: "2099-12-31",
          },
        }),
        400,
        "INVALID_INPUT",
        locale,
        "TaskErrors",
      );
      const completed = taskDtoSchema.parse(
        await json(
          await owner().post(`/api/tasks/${task.id}/status`, {
            headers: headers(locale),
            data: { action: "COMPLETE" },
          }),
        ),
      );
      expect(completed).toMatchObject({
        status: "DONE",
        projectId: created.id,
      });
      const detail = projectDetailDtoSchema.parse(
        await json(
          await owner().get(`/api/projects/${created.id}`, {
            headers: headers(locale),
          }),
        ),
      );
      expect(detail.tasks).toEqual([completed]);
      expect(detail.metrics).toMatchObject({
        done: 1,
        total: 1,
        open: 0,
        progress: 1,
      });
      await failure(
        await owner().delete(`/api/projects/${created.id}`, {
          headers: headers(locale),
        }),
        409,
        "CONFLICT",
        locale,
      );
      expect(await archive(created.id, false, locale)).toMatchObject({
        status: "ACTIVE",
        pinned: true,
      });
      const after = await database.activity.findMany({
        where: { OR: [{ projectId: created.id }, { taskId: task.id }] },
      });
      for (const item of before)
        expect(after.find((entry) => entry.id === item.id)).toEqual(item);
      expect(
        await database.projectPin.count({
          where: { projectId: created.id, userId: SEED_IDS.users.ali },
        }),
      ).toBe(1);
    });
  }
});
