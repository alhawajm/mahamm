import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GET as LIST, POST as CREATE } from "../../src/app/api/projects/route";
import {
  DELETE,
  GET,
  PATCH,
} from "../../src/app/api/projects/[projectId]/route";
import { POST as ARCHIVE } from "../../src/app/api/projects/[projectId]/archive/route";
import { POST as PIN } from "../../src/app/api/projects/[projectId]/pin/route";
import { systemClock } from "../../src/lib/clock";
import type { ProjectDto } from "../../src/lib/projects";
import type { SessionIdentity } from "../../src/server/auth/identity";
import { ProjectError } from "../../src/server/services/project-transaction";
import type {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  setProjectArchived,
  setProjectPinned,
  updateProject,
} from "../../src/server/services/projects";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

const dependencies = vi.hoisted(() => ({
  getActor: vi.fn<() => Promise<SessionIdentity | null>>(),
  createProject: vi.fn<typeof createProject>(),
  listProjects: vi.fn<typeof listProjects>(),
  getProject: vi.fn<typeof getProject>(),
  updateProject: vi.fn<typeof updateProject>(),
  deleteProject: vi.fn<typeof deleteProject>(),
  setProjectArchived: vi.fn<typeof setProjectArchived>(),
  setProjectPinned: vi.fn<typeof setProjectPinned>(),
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
vi.mock("../../src/server/services/projects", () => ({
  createProject: dependencies.createProject,
  listProjects: dependencies.listProjects,
  getProject: dependencies.getProject,
  updateProject: dependencies.updateProject,
  deleteProject: dependencies.deleteProject,
  setProjectArchived: dependencies.setProjectArchived,
  setProjectPinned: dependencies.setProjectPinned,
}));

const actor: SessionIdentity = {
  id: "project-route-actor",
  email: "projects@example.invalid",
  nameEn: "Fixture",
  nameAr: null,
  role: "MEMBER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const project: ProjectDto = {
  id: "project-route-example",
  name: "Website update",
  description: null,
  owner: { id: actor.id, nameEn: "Fixture", nameAr: null, active: true },
  departments: [],
  type: "STANDARD",
  eventDate: null,
  status: "ACTIVE",
  pinned: false,
  metrics: {
    done: 0,
    total: 0,
    inProgress: 0,
    inReview: 0,
    open: 0,
    progress: 0,
    health: { status: "ON_TRACK", reason: "ON_TRACK", count: 0 },
  },
  permissions: { edit: true, archive: true, delete: true },
  createdAt: "2026-10-28T07:00:00.000Z",
  updatedAt: "2026-10-28T07:00:00.000Z",
};
const detail = { ...project, people: [project.owner], tasks: [] };
const listing = {
  projects: [project],
  departments: [],
  owners: [project.owner],
};
const operations = [
  "list",
  "create",
  "read",
  "update",
  "delete",
  "archive",
  "pin",
] as const;
type Operation = (typeof operations)[number];
const mutations = ["create", "update", "delete", "archive", "pin"] as const;
const jsonMutations = ["create", "update", "archive", "pin"] as const;
const identified = ["read", "update", "delete", "archive", "pin"] as const;
const methods: Record<Operation, string> = {
  list: "GET",
  create: "POST",
  read: "GET",
  update: "PATCH",
  delete: "DELETE",
  archive: "POST",
  pin: "POST",
};
const services = {
  list: dependencies.listProjects,
  create: dependencies.createProject,
  read: dependencies.getProject,
  update: dependencies.updateProject,
  delete: dependencies.deleteProject,
  archive: dependencies.setProjectArchived,
  pin: dependencies.setProjectPinned,
};
function defaultBody(operation: Operation) {
  if (operation === "archive") return { archived: true };
  if (operation === "pin") return { pinned: true };
  return { name: project.name };
}
function request(
  operation: Operation,
  body: unknown = defaultBody(operation),
  headers: Record<string, string> = {},
  query = "",
) {
  const json = jsonMutations.some((entry) => entry === operation);
  const suffix =
    operation === "list" || operation === "create" ? "" : `/${project.id}`;
  const action =
    operation === "archive" || operation === "pin" ? `/${operation}` : "";
  return new Request(
    `http://localhost:3000/api/projects${suffix}${action}${query}`,
    {
      method: methods[operation],
      headers: {
        ...(methods[operation] !== "GET"
          ? { origin: "http://localhost:3000" }
          : {}),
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
  id = project.id,
) {
  const context = { params: Promise.resolve({ projectId: id }) };
  switch (operation) {
    case "list":
      return LIST(input);
    case "create":
      return CREATE(input);
    case "read":
      return GET(input, context);
    case "update":
      return PATCH(input, context);
    case "delete":
      return DELETE(input, context);
    case "archive":
      return ARCHIVE(input, context);
    case "pin":
      return PIN(input, context);
  }
}
async function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  const body = await response.json();
  expect(body).toEqual({
    error: { code, messageKey: expect.stringMatching(/^ProjectErrors\./) },
  });
  const key = body.error.messageKey.split(
    ".",
  )[1] as keyof typeof en.ProjectErrors;
  expect(en.ProjectErrors[key]).toBeTypeOf("string");
  expect(ar.ProjectErrors[key]).toMatch(/\p{Script=Arabic}/u);
  return body;
}

beforeEach(() => {
  vi.stubEnv("AUTH_URL", "http://localhost:3000");
  vi.clearAllMocks();
  dependencies.getActor.mockReset().mockResolvedValue(actor);
  dependencies.listProjects.mockReset().mockResolvedValue(listing);
  dependencies.createProject.mockReset().mockResolvedValue(project);
  dependencies.getProject.mockReset().mockResolvedValue(detail);
  dependencies.updateProject.mockReset().mockResolvedValue(project);
  dependencies.deleteProject.mockReset().mockResolvedValue({ id: project.id });
  dependencies.setProjectArchived.mockReset().mockResolvedValue(project);
  dependencies.setProjectPinned.mockReset().mockResolvedValue(project);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("project HTTP dispatch and output", () => {
  test.each(operations)(
    "%s passes the session actor and validates uncached output",
    async (operation) => {
      const response = await invoke(operation);
      expect(response.status).toBe(operation === "create" ? 201 : 200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("set-cookie")).toBeNull();
      const expected =
        operation === "list"
          ? listing
          : operation === "read"
            ? detail
            : operation === "delete"
              ? { id: project.id }
              : project;
      expect(await response.json()).toEqual(expected);
      const args =
        operation === "list"
          ? [{ mine: false }]
          : operation === "create"
            ? [{ name: project.name, departmentIds: [], type: "STANDARD" }]
            : operation === "read"
              ? [project.id, { blocked: false }]
              : operation === "delete"
                ? [project.id]
                : [project.id, defaultBody(operation)];
      expect(services[operation]).toHaveBeenCalledWith(
        {},
        actor,
        ...args,
        systemClock,
      );
      expect(dependencies.databaseAccess).toHaveBeenCalledOnce();
      for (const other of operations.filter((entry) => entry !== operation))
        expect(services[other]).not.toHaveBeenCalled();
    },
  );

  test.each(operations)(
    "%s denies anonymous callers before importing the database",
    async (operation) => {
      dependencies.getActor.mockResolvedValue(null);
      await failure(await invoke(operation), 401, "UNAUTHENTICATED");
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
      for (const service of Object.values(services))
        expect(service).not.toHaveBeenCalled();
    },
  );

  test.each(operations)(
    "%s rejects extra output fields with a generic unavailable response",
    async (operation) => {
      const value =
        operation === "list"
          ? listing
          : operation === "read"
            ? detail
            : operation === "delete"
              ? { id: project.id }
              : project;
      services[operation].mockResolvedValueOnce({
        ...value,
        internalTaskData: "must stay private",
      } as never);
      const body = await failure(await invoke(operation), 503, "UNAVAILABLE");
      expect(JSON.stringify(body)).not.toContain("must stay private");
    },
  );

  test("strictly validates nested owners, people, task rows and aggregate counts", async () => {
    const missingActive = {
      id: project.owner.id,
      nameEn: project.owner.nameEn,
      nameAr: project.owner.nameAr,
    };
    dependencies.listProjects.mockResolvedValueOnce({
      ...listing,
      owners: [missingActive],
    } as never);
    await failure(await invoke("list"), 503, "UNAVAILABLE");
    dependencies.getProject.mockResolvedValueOnce({
      ...detail,
      people: [{ ...project.owner, role: "ADMIN" }],
    } as never);
    await failure(await invoke("read"), 503, "UNAVAILABLE");
    dependencies.getProject.mockResolvedValueOnce({
      ...detail,
      tasks: [{ id: "hidden-task", title: "private title" }],
    } as never);
    await failure(await invoke("read"), 503, "UNAVAILABLE");
    dependencies.createProject.mockResolvedValueOnce({
      ...project,
      metrics: { ...project.metrics, total: -1 },
    });
    await failure(await invoke("create"), 503, "UNAVAILABLE");
  });

  test.each(identified)(
    "%s rejects malformed path identifiers before database access",
    async (operation) => {
      await failure(
        await invoke(operation, request(operation), " \u0000 "),
        400,
        "INVALID_INPUT",
      );
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );
});

describe("project mutations use the shared JSON and origin boundary", () => {
  test.each(mutations)(
    "%s rejects missing/foreign origins and cross-site hints before authentication",
    async (operation) => {
      const headers: Record<string, string>[] = [
        { origin: "" },
        { origin: "null" },
        { origin: "https://other.example.invalid" },
        { "sec-fetch-site": "cross-site" },
      ];
      for (const value of headers)
        await failure(
          await invoke(operation, request(operation, undefined, value)),
          403,
          "FORBIDDEN",
        );
      const missing = request(operation);
      missing.headers.delete("origin");
      await failure(await invoke(operation, missing), 403, "FORBIDDEN");
      expect(dependencies.getActor).not.toHaveBeenCalled();
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );

  test.each(jsonMutations)(
    "%s rejects forged actors, status and unexpected properties",
    async (operation) => {
      for (const forged of [
        { actor: { id: "someone-else", role: "ADMIN" } },
        { userId: "someone-else" },
        { status: "ARCHIVED" },
      ]) {
        await failure(
          await invoke(
            operation,
            request(operation, { ...defaultBody(operation), ...forged }),
          ),
          400,
          "INVALID_INPUT",
        );
      }
      expect(dependencies.getActor).not.toHaveBeenCalled();
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );

  test.each(jsonMutations)(
    "%s applies media type, actual byte limit, fatal UTF-8 and JSON checks",
    async (operation) => {
      await failure(
        await invoke(
          operation,
          request(operation, undefined, { "content-type": "text/plain" }),
        ),
        415,
        "INVALID_INPUT",
      );
      for (const [bytes, status] of [
        [new TextEncoder().encode("{"), 400],
        [new Uint8Array([0xff]), 400],
        [new Uint8Array(65537).fill(32), 413],
      ] as const) {
        const base = request(operation);
        const init: RequestInit & { duplex: "half" } = {
          method: methods[operation],
          headers: {
            ...Object.fromEntries(base.headers),
            "content-length": "1",
          },
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(bytes);
              controller.close();
            },
          }),
          duplex: "half",
        };
        await failure(
          await invoke(operation, new Request(base.url, init)),
          status,
          "INVALID_INPUT",
        );
      }
      expect(dependencies.getActor).not.toHaveBeenCalled();
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );

  test("archive and pin accept their explicit false values; DELETE needs no JSON body", async () => {
    expect(
      (await invoke("archive", request("archive", { archived: false }))).status,
    ).toBe(200);
    expect(dependencies.setProjectArchived).toHaveBeenCalledWith(
      {},
      actor,
      project.id,
      { archived: false },
      systemClock,
    );
    expect(
      (await invoke("pin", request("pin", { pinned: false }))).status,
    ).toBe(200);
    expect(dependencies.setProjectPinned).toHaveBeenCalledWith(
      {},
      actor,
      project.id,
      { pinned: false },
      systemClock,
    );
    expect((await invoke("delete")).status).toBe(200);
  });

  test("mutation origins honor AUTH_URL and the request-origin fallback", async () => {
    vi.stubEnv("AUTH_URL", "https://mahamm.example.invalid/base");
    expect(
      (
        await invoke(
          "pin",
          request("pin", undefined, {
            origin: "https://mahamm.example.invalid",
          }),
        )
      ).status,
    ).toBe(200);
    vi.stubEnv("AUTH_URL", " ");
    expect((await invoke("archive")).status).toBe(200);
    vi.stubEnv("AUTH_URL", "invalid");
    await failure(await invoke("delete"), 503, "UNAVAILABLE");
  });
});

describe("project query filters and safe failures", () => {
  test("passes typed list and task filters without accepting a chosen actor", async () => {
    expect(
      (
        await invoke(
          "list",
          request(
            "list",
            undefined,
            {},
            "?departmentId=marketing&type=EVENT&mine=true",
          ),
        )
      ).status,
    ).toBe(200);
    expect(dependencies.listProjects).toHaveBeenCalledWith(
      {},
      actor,
      { departmentId: "marketing", type: "EVENT", mine: true },
      systemClock,
    );
    expect(
      (
        await invoke(
          "read",
          request(
            "read",
            undefined,
            {},
            "?ownerId=colleague&due=WEEK&blocked=true",
          ),
        )
      ).status,
    ).toBe(200);
    expect(dependencies.getProject).toHaveBeenCalledWith(
      {},
      actor,
      project.id,
      { ownerId: "colleague", due: "WEEK", blocked: true },
      systemClock,
    );
    expect(
      (await invoke("list", request("list", undefined, {}, "?mine=false")))
        .status,
    ).toBe(200);
    expect(dependencies.listProjects).toHaveBeenLastCalledWith(
      {},
      actor,
      { mine: false },
      systemClock,
    );
  });

  test.each([
    ["list", "?mine=1"],
    ["list", "?mine=TRUE"],
    ["list", "?mine=true&mine=false"],
    ["list", "?type=UNKNOWN"],
    ["list", "?actorId=other"],
    ["list", "?__proto__=other"],
    ["list", "?departmentId="],
    ["read", "?blocked=yes"],
    ["read", "?due=TODAY"],
    ["read", "?ownerId=a&ownerId=b"],
    ["read", "?userId=other"],
    ["read", "?ownerId="],
  ] as const)(
    "%s rejects invalid/duplicate/unrecognized filter %s before loading the database",
    async (operation, query) => {
      await failure(
        await invoke(operation, request(operation, undefined, {}, query)),
        400,
        "INVALID_INPUT",
      );
      expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    },
  );

  test.each([
    ["INVALID_INPUT", 400],
    ["UNAUTHENTICATED", 401],
    ["FORBIDDEN", 403],
    ["NOT_FOUND", 404],
    ["CONFLICT", 409],
    ["UNAVAILABLE", 503],
  ] as const)(
    "maps service %s to translated uncached HTTP%s",
    async (code, status) => {
      dependencies.getProject.mockRejectedValueOnce(new ProjectError(code));
      await failure(await invoke("read"), status, code);
    },
  );

  test("missing projects and hidden-content service failures return identical safe 404s", async () => {
    dependencies.getProject.mockRejectedValueOnce(
      new ProjectError("NOT_FOUND"),
    );
    const missing = await failure(
      await invoke("read", request("read"), "missing"),
      404,
      "NOT_FOUND",
    );
    dependencies.getProject.mockRejectedValueOnce(
      new ProjectError("NOT_FOUND"),
    );
    expect(await failure(await invoke("read"), 404, "NOT_FOUND")).toEqual(
      missing,
    );
  });

  test("unknown failures never serialize database messages or private content", async () => {
    dependencies.deleteProject.mockRejectedValueOnce(
      new Error("database connection and private task title"),
    );
    const response = await invoke("delete");
    const body = await failure(response, 503, "UNAVAILABLE");
    expect(JSON.stringify(body)).not.toMatch(
      /database connection|private task title/,
    );
  });
});
