import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST as boardPost } from "../../src/app/api/projects/[projectId]/board/route";
import {
  GET as statusGet,
  POST as statusPost,
} from "../../src/app/api/tasks/[taskId]/status/route";
import { POST as blockPost } from "../../src/app/api/tasks/[taskId]/block/route";
import type { Task } from "../../src/generated/prisma/client";
import { taskWipActorHeader } from "../../src/lib/task-lifecycle";
import { taskDto } from "../../src/lib/tasks";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type { moveProjectBoardTask } from "../../src/server/services/project-board";
import {
  type changeTaskStatus,
  type changeTaskBlock,
  type getTaskWipOptions,
} from "../../src/server/services/task-lifecycle";
import { TaskError } from "../../src/server/services/tasks";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

const dependencies = vi.hoisted(() => ({
  getActor: vi.fn<() => Promise<SessionIdentity | null>>(),
  status: vi.fn<typeof changeTaskStatus>(),
  block: vi.fn<typeof changeTaskBlock>(),
  wipOptions: vi.fn<typeof getTaskWipOptions>(),
  moveBoard: vi.fn<typeof moveProjectBoardTask>(),
  databaseAccess: vi.fn(),
}));
vi.mock("../../src/server/auth/auth", () => ({
  getActor: dependencies.getActor,
}));
vi.mock("../../src/server/db", () => ({
  get db() {
    dependencies.databaseAccess();
    return {};
  },
}));
vi.mock("../../src/server/services/project-board", () => ({
  moveProjectBoardTask: dependencies.moveBoard,
}));
vi.mock("../../src/server/services/task-lifecycle", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../src/server/services/task-lifecycle")
  >()),
  changeTaskStatus: dependencies.status,
  changeTaskBlock: dependencies.block,
  getTaskWipOptions: dependencies.wipOptions,
}));

const actor: SessionIdentity = {
  id: "lifecycle-route-actor",
  email: "lifecycle@example.invalid",
  nameEn: "Fixture",
  nameAr: null,
  role: "MEMBER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const instant = new Date("2026-10-28T07:00:00.000Z");
const task: Task = {
  id: "lifecycle-route-task",
  title: "Prepare the agenda",
  description: null,
  searchText: "internal search content",
  projectId: null,
  ownerId: actor.id,
  creatorId: actor.id,
  requesterId: actor.id,
  reviewerId: null,
  status: "IN_PROGRESS",
  acceptance: "ACCEPTED",
  declineReason: null,
  declineNote: null,
  priority: "NORMAL",
  dueDate: new Date("2026-10-29T00:00:00.000Z"),
  dueTime: null,
  plannedDate: null,
  isPrivate: false,
  isBlocked: false,
  blockedReason: null,
  blockedSince: null,
  rolloverCount: 0,
  lastActivityAt: instant,
  startedAt: instant,
  completedAt: null,
  droppedAt: null,
  dropReason: null,
  duplicateOfId: null,
  templateItemId: null,
  eventRequestBatchId: null,
  recurrenceId: null,
  sortKey: null,
  createdAt: instant,
  updatedAt: instant,
};
const routes = [
  {
    name: "status",
    handler: statusPost,
    service: dependencies.status,
    body: { action: "START", startAnyway: true },
  },
  {
    name: "block",
    handler: blockPost,
    service: dependencies.block,
    body: { action: "BLOCK", reason: "Waiting for source material" },
  },
] as const;
function request(
  name: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return postRequest(`/api/tasks/${task.id}/${name}`, body, headers);
}
function postRequest(
  path: string,
  body: unknown,
  headers: Record<string, string>,
) {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
const context = () => ({ params: Promise.resolve({ taskId: task.id }) });
function optionsRequest(expectedActor?: string) {
  return new Request(`http://localhost:3000/api/tasks/${task.id}/status`, {
    headers: expectedActor ? { [taskWipActorHeader]: expectedActor } : {},
  });
}
async function failure(
  response: Response,
  status: number,
  code: string,
  key: string,
) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(await response.json()).toEqual({
    error: { code, messageKey: `TaskErrors.${key}` },
  });
}
beforeEach(() => {
  vi.stubEnv("AUTH_URL", "http://localhost:3000");
  dependencies.getActor.mockReset().mockResolvedValue(actor);
  dependencies.status.mockReset().mockResolvedValue(task);
  dependencies.block.mockReset().mockResolvedValue(task);
  dependencies.wipOptions.mockReset().mockResolvedValue({ pauseOptions: [] });
  dependencies.moveBoard.mockReset().mockResolvedValue(task);
  dependencies.databaseAccess.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("lifecycle POST routes", () => {
  for (const route of routes) {
    test(`${route.name} dispatches validated commands with session identity and returns an uncached DTO`, async () => {
      const response = await route.handler(
        request(route.name, route.body),
        context(),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(await response.json()).toEqual(taskDto(task));
      expect(route.service).toHaveBeenCalledWith(
        {},
        actor,
        task.id,
        route.body,
        expect.objectContaining({ now: expect.any(Function) }),
      );
      expect(dependencies.databaseAccess).toHaveBeenCalledOnce();
      expect(
        route.name === "status" ? dependencies.block : dependencies.status,
      ).not.toHaveBeenCalled();
    });
    test(`${route.name} denies anonymous and cross-origin commands before DB access`, async () => {
      await failure(
        await route.handler(
          request(route.name, route.body, {
            origin: "https://attacker.example.invalid",
          }),
          context(),
        ),
        403,
        "FORBIDDEN",
        "forbidden",
      );
      expect(dependencies.getActor).not.toHaveBeenCalled();
      dependencies.getActor.mockResolvedValue(null);
      await failure(
        await route.handler(request(route.name, route.body), context()),
        401,
        "UNAUTHENTICATED",
        "unauthenticated",
      );
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
      expect(route.service).not.toHaveBeenCalled();
    });
    test(`${route.name} rejects caller identities and direct state injection`, async () => {
      for (const extra of [
        { actorId: "other-user" },
        { userId: "other-user" },
        { status: "DONE" },
        { isBlocked: true },
        { acceptance: "ACCEPTED" },
      ]) {
        await failure(
          await route.handler(
            request(route.name, { ...route.body, ...extra }),
            context(),
          ),
          400,
          "INVALID_INPUT",
          "invalidInput",
        );
      }
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
      expect(route.service).not.toHaveBeenCalled();
    });
    test(`${route.name} preserves domain privacy and authorization errors`, async () => {
      route.service.mockRejectedValueOnce(new TaskError("NOT_FOUND"));
      await failure(
        await route.handler(request(route.name, route.body), context()),
        404,
        "NOT_FOUND",
        "notFound",
      );
      route.service.mockRejectedValueOnce(new TaskError("FORBIDDEN"));
      await failure(
        await route.handler(request(route.name, route.body), context()),
        403,
        "FORBIDDEN",
        "forbidden",
      );
    });
    test(`${route.name} sanitizes unexpected service failures`, async () => {
      const log = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      route.service.mockRejectedValueOnce(new Error("private task contents"));
      await failure(
        await route.handler(request(route.name, route.body), context()),
        503,
        "UNAVAILABLE",
        "unavailable",
      );
      expect(log).not.toHaveBeenCalled();
    });
  }

  test.each([
    { action: "SEND_FOR_REVIEW", reviewerId: "selected-reviewer" },
    { action: "APPROVE" },
    { action: "RETURN", comment: "Please revise the heading." },
    { action: "DROP", reason: "No longer needed" },
    { action: "REOPEN" },
  ])(
    "status forwards the $action command fields without substituting the actor",
    async (body) => {
      expect(
        (await statusPost(request("status", body), context())).status,
      ).toBe(200);
      expect(dependencies.status).toHaveBeenCalledWith(
        {},
        actor,
        task.id,
        body,
        expect.any(Object),
      );
    },
  );
  test("START defaults to requiring WIP confirmation and forwards an explicit override", async () => {
    expect(
      (await statusPost(request("status", { action: "START" }), context()))
        .status,
    ).toBe(200);
    expect(dependencies.status).toHaveBeenLastCalledWith(
      {},
      actor,
      task.id,
      { action: "START", startAnyway: false },
      expect.any(Object),
    );
    expect(
      (
        await statusPost(
          request("status", { action: "START", startAnyway: true }),
          context(),
        )
      ).status,
    ).toBe(200);
    expect(dependencies.status).toHaveBeenLastCalledWith(
      {},
      actor,
      task.id,
      { action: "START", startAnyway: true },
      expect.any(Object),
    );
  });
  test("START can name a pause candidate or override the limit", async () => {
    const selection = { action: "START", pauseTaskId: "another-task" };
    const response = await statusPost(
      request("status", selection, { [taskWipActorHeader]: actor.id }),
      context(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(taskDto(task));
    expect(dependencies.status).toHaveBeenCalledWith(
      {},
      actor,
      task.id,
      { ...selection, startAnyway: false },
      expect.any(Object),
    );
    await failure(
      await statusPost(
        request("status", { ...selection, startAnyway: true }),
        context(),
      ),
      400,
      "INVALID_INPUT",
      "invalidInput",
    );
    expect(dependencies.status).toHaveBeenCalledOnce();
  });
  test("UNBLOCK forwards only its explicit command", async () => {
    expect(
      (await blockPost(request("block", { action: "UNBLOCK" }), context()))
        .status,
    ).toBe(200);
    expect(dependencies.block).toHaveBeenCalledWith(
      {},
      actor,
      task.id,
      { action: "UNBLOCK" },
      expect.any(Object),
    );
  });
  test("WIP_LIMIT is a generic 409 confirmation without counts or task details", async () => {
    dependencies.status.mockRejectedValueOnce(
      Object.assign(new TaskError("WIP_LIMIT"), {
        count: 99,
        ownerId: "other-person",
        titles: ["private task contents"],
      }),
    );
    await failure(
      await statusPost(request("status", { action: "START" }), context()),
      409,
      "WIP_LIMIT",
      "wipLimit",
    );
    expect(en.TaskErrors.wipLimit).not.toMatch(/\d/);
    expect(ar.TaskErrors.wipLimit).toMatch(/\p{Script=Arabic}/u);
    expect(ar.TaskErrors.wipLimit).not.toMatch(/\d/);
  });
});

describe("pause-and-start writes", () => {
  const projectId = "lifecycle-project";
  const boardContext = { params: Promise.resolve({ projectId }) };
  const selection = { action: "START", pauseTaskId: "another-task" };
  const boardMove = {
    taskId: task.id,
    from: "TODO",
    to: "IN_PROGRESS",
    command: selection,
  };
  const boardRequest = (body: unknown, headers: Record<string, string> = {}) =>
    postRequest(`/api/projects/${projectId}/board`, body, headers);

  test.each([undefined, "previous-account"])(
    "rejects unbound or stale pause selections in both transports without database access",
    async (expectedActor) => {
      const headers: Record<string, string> = expectedActor
        ? { [taskWipActorHeader]: expectedActor }
        : {};
      await failure(
        await statusPost(request("status", selection, headers), context()),
        403,
        "FORBIDDEN",
        "forbidden",
      );
      await failure(
        await boardPost(boardRequest(boardMove, headers), boardContext),
        403,
        "FORBIDDEN",
        "forbidden",
      );
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
      expect(dependencies.status).not.toHaveBeenCalled();
      expect(dependencies.moveBoard).not.toHaveBeenCalled();
    },
  );

  test("Board forwards an actor-bound pause selection and still accepts ordinary starts", async () => {
    const response = await boardPost(
      boardRequest(boardMove, { [taskWipActorHeader]: actor.id }),
      boardContext,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(taskDto(task));
    expect(dependencies.moveBoard).toHaveBeenLastCalledWith(
      {},
      actor,
      projectId,
      { ...boardMove, command: { ...selection, startAnyway: false } },
      expect.any(Object),
    );
    expect(
      (
        await boardPost(
          boardRequest({ ...boardMove, command: { action: "START" } }),
          boardContext,
        )
      ).status,
    ).toBe(200);
    expect(dependencies.moveBoard).toHaveBeenLastCalledWith(
      {},
      actor,
      projectId,
      { ...boardMove, command: { action: "START", startAnyway: false } },
      expect.any(Object),
    );
  });
});

describe("WIP options GET route", () => {
  test("returns uncached, actor-bound pause options", async () => {
    const options = {
      pauseOptions: [{ id: "started-task", title: "Review workshop notes" }],
    };
    dependencies.wipOptions.mockResolvedValueOnce(options);
    const response = await statusGet(optionsRequest(actor.id), context());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(options);
    expect(dependencies.wipOptions).toHaveBeenCalledWith(
      {},
      actor,
      task.id,
      expect.objectContaining({ now: expect.any(Function) }),
    );
  });

  test.each([undefined, "previous-account"])(
    "rejects an unbound or stale actor before database access",
    async (expectedActor) => {
      await failure(
        await statusGet(optionsRequest(expectedActor), context()),
        403,
        "FORBIDDEN",
        "forbidden",
      );
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
      expect(dependencies.wipOptions).not.toHaveBeenCalled();
    },
  );

  test("requires sign-in and preserves the private-target response", async () => {
    dependencies.getActor.mockResolvedValueOnce(null);
    await failure(
      await statusGet(optionsRequest(actor.id), context()),
      401,
      "UNAUTHENTICATED",
      "unauthenticated",
    );
    expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    dependencies.wipOptions.mockRejectedValueOnce(new TaskError("NOT_FOUND"));
    await failure(
      await statusGet(optionsRequest(actor.id), context()),
      404,
      "NOT_FOUND",
      "notFound",
    );
  });
});
