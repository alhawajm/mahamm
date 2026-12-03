import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST } from "../../src/app/api/tasks/route";
import { DELETE, GET, PATCH } from "../../src/app/api/tasks/[taskId]/route";
import type { Task } from "../../src/generated/prisma/client";
import { taskDto } from "../../src/lib/tasks";
import type { SessionIdentity } from "../../src/server/auth/identity";
import {
  TaskError,
  type createTask,
  type deleteTask,
  type getTask,
  type updateTask,
} from "../../src/server/services/tasks";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

const dependencies = vi.hoisted(() => ({
  getActor: vi.fn<() => Promise<SessionIdentity | null>>(),
  createTask: vi.fn<typeof createTask>(),
  getTask: vi.fn<typeof getTask>(),
  updateTask: vi.fn<typeof updateTask>(),
  deleteTask: vi.fn<typeof deleteTask>(),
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
vi.mock("../../src/server/services/tasks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/server/services/tasks")>()),
  createTask: dependencies.createTask,
  getTask: dependencies.getTask,
  updateTask: dependencies.updateTask,
  deleteTask: dependencies.deleteTask,
}));

const actor: SessionIdentity = {
  id: "task-route-actor",
  email: "tasks@example.invalid",
  nameEn: "Fixture",
  nameAr: null,
  role: "MEMBER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const instant = new Date("2026-10-28T07:00:00.000Z");
const task: Task = {
  id: "task-route-example",
  title: "Prepare the agenda",
  description: null,
  searchText: "internal search value",
  projectId: null,
  ownerId: actor.id,
  creatorId: actor.id,
  requesterId: actor.id,
  reviewerId: null,
  status: "TODO",
  acceptance: "ACCEPTED",
  declineReason: null,
  declineNote: null,
  priority: "NORMAL",
  dueDate: new Date("2026-10-29T00:00:00.000Z"),
  dueTime: null,
  plannedDate: null,
  isPrivate: true,
  isBlocked: false,
  blockedReason: null,
  blockedSince: null,
  rolloverCount: 0,
  lastActivityAt: instant,
  startedAt: null,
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
type Operation = "create" | "read" | "update" | "delete";
const operations = ["create", "read", "update", "delete"] as const;
const mutations = ["create", "update", "delete"] as const;
const jsonMutations = ["create", "update"] as const;
const methods = {
  create: "POST",
  read: "GET",
  update: "PATCH",
  delete: "DELETE",
};

function request(
  operation: Operation,
  body: unknown = { title: "Prepare the agenda" },
  headers: Record<string, string> = {},
) {
  const json = operation === "create" || operation === "update";
  return new Request(
    `http://localhost:3000/api/tasks${operation === "create" ? "" : `/${task.id}`}`,
    {
      method: methods[operation],
      headers: {
        ...(operation !== "read" ? { origin: "http://localhost:3000" } : {}),
        ...(json ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: json ? JSON.stringify(body) : undefined,
    },
  );
}
function invoke(
  operation: Operation,
  input = request(operation),
  id = task.id,
) {
  const context = { params: Promise.resolve({ taskId: id }) };
  switch (operation) {
    case "create":
      return POST(input);
    case "read":
      return GET(input, context);
    case "update":
      return PATCH(input, context);
    case "delete":
      return DELETE(input, context);
  }
}
function streamed(
  operation: "create" | "update",
  chunks: Uint8Array[],
  headers: Record<string, string> = {},
  cancel?: () => void,
) {
  const base = request(operation);
  const init: RequestInit & { duplex: "half" } = {
    method: methods[operation],
    headers: { ...Object.fromEntries(base.headers), ...headers },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
      cancel,
    }),
    duplex: "half",
  };
  return new Request(base.url, init);
}
async function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  const body = await response.json();
  expect(body.error.code).toBe(code);
  expect(body.error.messageKey).toMatch(/^TaskErrors\./);
  const key = body.error.messageKey.split(".")[1] as keyof typeof en.TaskErrors;
  expect(en.TaskErrors[key]).toBeTypeOf("string");
  expect(ar.TaskErrors[key]).toMatch(/\p{Script=Arabic}/u);
  expect(Object.keys(body)).toEqual(["error"]);
  expect(Object.keys(body.error)).toEqual(["code", "messageKey"]);
}

beforeEach(() => {
  vi.stubEnv("AUTH_URL", "http://localhost:3000");
  dependencies.getActor.mockReset().mockResolvedValue(actor);
  dependencies.databaseAccess.mockReset();
  dependencies.createTask.mockReset().mockResolvedValue(task);
  dependencies.getTask.mockReset().mockResolvedValue(task);
  dependencies.updateTask.mockReset().mockResolvedValue(task);
  dependencies.deleteTask.mockReset().mockResolvedValue({ id: task.id });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("task HTTP boundary", () => {
  test("accepts checklist text at creation without accepting item bookkeeping", async () => {
    const base = request("create");
    const response = await POST(
      new Request(base.url, {
        method: "POST",
        headers: base.headers,
        body: JSON.stringify({
          title: "Capture",
          checklist: ["  First  ", "ثانياً"],
        }),
      }),
    );
    expect(response.status).toBe(201);
    expect(dependencies.createTask.mock.calls[0]?.[2]).toMatchObject({
      title: "Capture",
      checklist: ["First", "ثانياً"],
    });
  });

  test.each(
    [[{ text: "Step", done: true }], [" "], ["step\u0000"]].map((checklist) => [
      checklist,
    ]),
  )(
    "rejects invalid checklist JSON before loading identity or database: %j",
    async (checklist) => {
      const base = request("create");
      await failure(
        await POST(
          new Request(base.url, {
            method: "POST",
            headers: base.headers,
            body: JSON.stringify({ title: "Capture", checklist }),
          }),
        ),
        400,
        "INVALID_INPUT",
      );
      expect(dependencies.getActor).not.toHaveBeenCalled();
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
      expect(dependencies.createTask).not.toHaveBeenCalled();
    },
  );

  test.each(operations)(
    "%s uses the session actor and returns validated uncached output",
    async (operation) => {
      const response = await invoke(operation);
      expect(response.status).toBe(operation === "create" ? 201 : 200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(await response.json()).toEqual(
        operation === "delete" ? { id: task.id } : taskDto(task),
      );
      const clock = expect.objectContaining({ now: expect.any(Function) });
      if (operation === "create")
        expect(dependencies.createTask).toHaveBeenCalledWith(
          {},
          actor,
          {
            title: task.title,
            priority: "NORMAL",
            isPrivate: false,
            assignDirectly: false,
          },
          clock,
        );
      if (operation === "read")
        expect(dependencies.getTask).toHaveBeenCalledWith({}, actor, task.id);
      if (operation === "update")
        expect(dependencies.updateTask).toHaveBeenCalledWith(
          {},
          actor,
          task.id,
          { title: task.title },
          clock,
        );
      if (operation === "delete")
        expect(dependencies.deleteTask).toHaveBeenCalledWith(
          {},
          actor,
          task.id,
          clock,
        );
      expect(dependencies.databaseAccess).toHaveBeenCalledOnce();
    },
  );
  test("keeps internal search and relation bookkeeping out of task responses", async () => {
    const body = await (
      await GET(request("read"), {
        params: Promise.resolve({ taskId: task.id }),
      })
    ).json();
    expect(body.dueDate).toBe("2026-10-29");
    expect(body.createdAt).toBe(instant.toISOString());
    for (const key of [
      "searchText",
      "sortKey",
      "duplicateOfId",
      "templateItemId",
      "eventRequestBatchId",
      "recurrenceId",
      "declineNote",
    ])
      expect(body).not.toHaveProperty(key);
  });
  test.each(operations)(
    "%s denies anonymous callers before loading the database",
    async (operation) => {
      dependencies.getActor.mockResolvedValue(null);
      await failure(await invoke(operation), 401, "UNAUTHENTICATED");
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
      for (const service of [
        dependencies.createTask,
        dependencies.getTask,
        dependencies.updateTask,
        dependencies.deleteTask,
      ])
        expect(service).not.toHaveBeenCalled();
    },
  );
  test.each(mutations)(
    "%s rejects forged origins before auth or database work",
    async (operation) => {
      const invalidHeaders: Record<string, string>[] = [
        { origin: "https://attacker.example.invalid" },
        { origin: "null" },
        { origin: "" },
        { origin: "http://localhost:3000/path" },
        { "sec-fetch-site": "cross-site" },
        { "sec-fetch-site": "CROSS-SITE" },
      ];
      for (const headers of invalidHeaders) {
        await failure(
          await invoke(operation, request(operation, undefined, headers)),
          403,
          "FORBIDDEN",
        );
      }
      const missing = request(operation);
      missing.headers.delete("origin");
      missing.headers.set("sec-fetch-site", "same-origin");
      await failure(await invoke(operation, missing), 403, "FORBIDDEN");
      expect(dependencies.getActor).not.toHaveBeenCalled();
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );
  test.each(mutations)(
    "%s honors the public HTTPS origin and request-origin fallback",
    async (operation) => {
      vi.stubEnv("AUTH_URL", "https://mahamm.example.invalid/base");
      expect(
        (
          await invoke(
            operation,
            request(operation, undefined, {
              origin: "https://mahamm.example.invalid",
            }),
          )
        ).status,
      ).toBe(operation === "create" ? 201 : 200);
      for (const configured of [undefined, "", "   "]) {
        vi.stubEnv("AUTH_URL", configured);
        expect((await invoke(operation)).status).toBe(
          operation === "create" ? 201 : 200,
        );
      }
    },
  );
  test.each(mutations)(
    "%s fails closed for malformed or non-HTTP origin configuration",
    async (operation) => {
      for (const configured of ["not a URL", "file:///tmp/mahamm"]) {
        vi.stubEnv("AUTH_URL", configured);
        await failure(await invoke(operation), 503, "UNAVAILABLE");
      }
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );
  test.each(jsonMutations)(
    "%s requires JSON media type but accepts its case/charset variants",
    async (operation) => {
      for (const type of [
        "",
        "text/plain",
        "application/x-www-form-urlencoded",
      ])
        await failure(
          await invoke(
            operation,
            request(operation, undefined, { "content-type": type }),
          ),
          415,
          "INVALID_INPUT",
        );
      expect(
        (
          await invoke(
            operation,
            request(operation, undefined, {
              "content-type": "Application/JSON; charset=utf-8",
            }),
          )
        ).status,
      ).toBe(operation === "create" ? 201 : 200);
    },
  );
  test.each(jsonMutations)(
    "%s limits declared and actual bytes including multibyte and split UTF-8",
    async (operation) => {
      for (const length of ["65537", "-1", "invalid"])
        await failure(
          await invoke(
            operation,
            request(operation, undefined, { "content-length": length }),
          ),
          413,
          "INVALID_INPUT",
        );
      const encoder = new TextEncoder();
      const ordinary = encoder.encode(
        JSON.stringify({ title: "Prepare the agenda" }),
      );
      const exact = new Uint8Array(65536).fill(32);
      exact.set(ordinary);
      expect(
        (await invoke(operation, streamed(operation, [exact]))).status,
      ).toBe(operation === "create" ? 201 : 200);
      await failure(
        await invoke(
          operation,
          streamed(operation, [new Uint8Array(65537).fill(32)], {
            "content-length": "1",
          }),
        ),
        413,
        "INVALID_INPUT",
      );
      const arabic = encoder.encode(JSON.stringify({ title: "تجهيز الملخّص" }));
      const split = arabic.findIndex((byte) => byte >= 128) + 1;
      expect(
        (
          await invoke(
            operation,
            streamed(operation, [arabic.slice(0, split), arabic.slice(split)]),
          )
        ).status,
      ).toBe(operation === "create" ? 201 : 200);
      const multibyte = encoder.encode(
        JSON.stringify({ title: "م".repeat(32768) }),
      );
      await failure(
        await invoke(operation, streamed(operation, [multibyte])),
        413,
        "INVALID_INPUT",
      );
    },
  );
  test.each(jsonMutations)(
    "%s rejects malformed JSON, invalid UTF-8 and absent bodies",
    async (operation) => {
      const input = request(operation);
      for (const body of ["", '{"title":', "null", "[]"])
        await failure(
          await invoke(
            operation,
            new Request(input.url, {
              method: methods[operation],
              headers: input.headers,
              body,
            }),
          ),
          400,
          "INVALID_INPUT",
        );
      await failure(
        await invoke(
          operation,
          new Request(input.url, {
            method: methods[operation],
            headers: input.headers,
          }),
        ),
        400,
        "INVALID_INPUT",
      );
      const encoder = new TextEncoder();
      await failure(
        await invoke(
          operation,
          streamed(operation, [
            encoder.encode('{"title":"'),
            new Uint8Array([0xc3, 0x28]),
            encoder.encode('"}'),
          ]),
        ),
        400,
        "INVALID_INPUT",
      );
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );
  test.each(jsonMutations)(
    "%s rejects client-selected identities and server-managed fields",
    async (operation) => {
      for (const extra of [
        { actorId: "other-user" },
        { userId: "other-user" },
        { creatorId: "other-user" },
        { status: "DONE" },
        { acceptance: "ACCEPTED" },
        { role: "ADMIN" },
        { lastActivityAt: instant.toISOString() },
      ])
        await failure(
          await invoke(
            operation,
            request(operation, { title: task.title, ...extra }),
          ),
          400,
          "INVALID_INPUT",
        );
      await failure(
        await invoke(operation, request(operation, { title: "  " })),
        400,
        "INVALID_INPUT",
      );
      if (operation === "update")
        await failure(
          await invoke(operation, request(operation, {})),
          400,
          "INVALID_INPUT",
        );
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );
  test.each(["read", "update", "delete"] as const)(
    "%s validates the dynamic task ID before database work",
    async (operation) => {
      for (const id of ["", "   ", "\u0000"])
        await failure(
          await invoke(operation, request(operation), id),
          400,
          "INVALID_INPUT",
        );
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );
  test("DELETE requires no JSON body and never accepts a body-selected actor", async () => {
    const input = request("delete");
    const forged = new Request(input.url, {
      method: "DELETE",
      headers: input.headers,
      body: JSON.stringify({ actorId: "other-user", userId: "other-user" }),
    });
    expect(
      (await DELETE(forged, { params: Promise.resolve({ taskId: task.id }) }))
        .status,
    ).toBe(200);
    expect(dependencies.deleteTask).toHaveBeenCalledWith(
      {},
      actor,
      task.id,
      expect.any(Object),
    );
  });
  test.each(operations)(
    "%s maps domain errors without exposing hidden tasks or private content",
    async (operation) => {
      const service = {
        create: dependencies.createTask,
        read: dependencies.getTask,
        update: dependencies.updateTask,
        delete: dependencies.deleteTask,
      }[operation];
      for (const [code, status] of [
        ["INVALID_INPUT", 400],
        ["UNAUTHENTICATED", 401],
        ["FORBIDDEN", 403],
        ["NOT_FOUND", 404],
        ["CONFLICT", 409],
        ["UNAVAILABLE", 503],
      ] as const) {
        service.mockRejectedValueOnce(new TaskError(code));
        await failure(await invoke(operation), status, code);
      }
    },
  );
  test.each(operations)(
    "%s sanitizes unexpected service and authentication errors",
    async (operation) => {
      const log = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const service = {
        create: dependencies.createTask,
        read: dependencies.getTask,
        update: dependencies.updateTask,
        delete: dependencies.deleteTask,
      }[operation];
      service.mockRejectedValueOnce(
        new Error("private task title and database details"),
      );
      const response = await invoke(operation);
      expect(await response.clone().text()).not.toContain("private task title");
      await failure(response, 503, "UNAVAILABLE");
      dependencies.getActor.mockRejectedValueOnce(
        new Error("private session details"),
      );
      await failure(await invoke(operation), 503, "UNAVAILABLE");
      expect(log).not.toHaveBeenCalled();
    },
  );
  test.each(operations)(
    "%s rejects malformed service output rather than serializing it",
    async (operation) => {
      if (operation === "delete")
        dependencies.deleteTask.mockResolvedValueOnce({ id: "" });
      else {
        const invalid = { ...task, ownerId: "" };
        if (operation === "create")
          dependencies.createTask.mockResolvedValueOnce(invalid);
        if (operation === "read")
          dependencies.getTask.mockResolvedValueOnce(invalid);
        if (operation === "update")
          dependencies.updateTask.mockResolvedValueOnce(invalid);
      }
      await failure(await invoke(operation), 503, "UNAVAILABLE");
    },
  );
});
