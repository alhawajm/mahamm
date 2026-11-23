import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GET, PATCH } from "../../src/app/api/me/project-view/route";
import type { ProjectViewDto } from "../../src/lib/project-view";
import type { SessionIdentity } from "../../src/server/auth/identity";
import { updateOwnProjectView } from "../../src/server/services/project-view";

const dependencies = vi.hoisted(() => ({
  getActor: vi.fn<() => Promise<SessionIdentity | null>>(),
  findUnique: vi.fn<(query: unknown) => Promise<ProjectViewDto | null>>(),
  update: vi.fn<(query: unknown) => Promise<ProjectViewDto>>(),
}));
vi.mock("../../src/server/auth/auth", () => ({
  getActor: dependencies.getActor,
}));
vi.mock("../../src/server/db", () => ({
  db: {
    user: { findUnique: dependencies.findUnique, update: dependencies.update },
  },
}));

const actor: SessionIdentity = {
  id: "project-view-actor",
  email: "project-view-fixture@example.invalid",
  nameEn: "Fixture",
  nameAr: null,
  role: "MEMBER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const origin = "http://localhost:3000";
const url = `${origin}/api/me/project-view`;

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "PATCH",
    headers: { origin, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function expectReply(response: Response, status: number, body: unknown) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.getSetCookie()).toEqual([]);
  expect(await response.json()).toEqual(body);
}

beforeEach(() => {
  vi.stubEnv("AUTH_URL", origin);
  dependencies.getActor.mockReset().mockResolvedValue(actor);
  dependencies.findUnique
    .mockReset()
    .mockResolvedValue({ projectView: "LIST" });
  dependencies.update.mockReset().mockResolvedValue({ projectView: "BOARD" });
});
afterEach(() => vi.unstubAllEnvs());

test("reads and updates only the active session actor's Project view with uncached cookie-free replies", async () => {
  await expectReply(await GET(), 200, { projectView: "LIST" });
  expect(dependencies.findUnique).toHaveBeenCalledWith({
    where: { id: actor.id, active: true },
    select: { projectView: true },
  });
  await expectReply(await PATCH(request({ projectView: "BOARD" })), 200, {
    projectView: "BOARD",
  });
  expect(dependencies.update).toHaveBeenCalledWith({
    where: { id: actor.id, active: true },
    data: { projectView: "BOARD", updatedAt: expect.any(Date) },
    select: { projectView: true },
  });
});

test("anonymous and inactive sessions cannot read or update a Project view", async () => {
  dependencies.getActor.mockResolvedValue(null);
  await expectReply(await GET(), 401, {
    error: {
      code: "UNAUTHENTICATED",
      messageKey: "ProjectErrors.unauthenticated",
    },
  });
  await expectReply(await PATCH(request({ projectView: "BOARD" })), 401, {
    error: {
      code: "UNAUTHENTICATED",
      messageKey: "ProjectErrors.unauthenticated",
    },
  });
  dependencies.getActor.mockResolvedValue({ ...actor, active: false });
  await expectReply(await GET(), 403, {
    error: { code: "FORBIDDEN", messageKey: "ProjectErrors.forbidden" },
  });
  await expectReply(await PATCH(request({ projectView: "BOARD" })), 403, {
    error: { code: "FORBIDDEN", messageKey: "ProjectErrors.forbidden" },
  });
  expect(dependencies.findUnique).not.toHaveBeenCalled();
  expect(dependencies.update).not.toHaveBeenCalled();
});

test.each([
  {},
  { projectView: "board" },
  { projectView: "BOARD", userId: "other-user" },
  { projectView: "BOARD", theme: "DARK" },
])("rejects malformed or targeted preference payloads %#", async (body) => {
  await expectReply(await PATCH(request(body)), 400, {
    error: { code: "INVALID_INPUT", messageKey: "ProjectErrors.invalidInput" },
  });
  expect(dependencies.getActor).not.toHaveBeenCalled();
  expect(dependencies.update).not.toHaveBeenCalled();
});

test.each([
  [{ origin: "https://other.example.invalid" }, 403, "FORBIDDEN", "forbidden"],
  [{ "sec-fetch-site": "cross-site" }, 403, "FORBIDDEN", "forbidden"],
  [{ "content-type": "text/plain" }, 415, "INVALID_INPUT", "invalidInput"],
  [{ "content-length": "65537" }, 413, "INVALID_INPUT", "invalidInput"],
] as const)(
  "rejects requests outside the same-origin JSON boundary %#",
  async (headers, status, code, key) => {
    await expectReply(
      await PATCH(request({ projectView: "BOARD" }, headers)),
      status,
      {
        error: { code, messageKey: `ProjectErrors.${key}` },
      },
    );
    expect(dependencies.getActor).not.toHaveBeenCalled();
    expect(dependencies.update).not.toHaveBeenCalled();
  },
);

test("the service also validates callers, body and clock outside the web route", async () => {
  const { db } = await import("../../src/server/db");
  const clock = { now: () => new Date(NaN) };
  await expect(
    updateOwnProjectView(db, null, { projectView: "BOARD" }, clock),
  ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  await expect(
    updateOwnProjectView(
      db,
      actor,
      { projectView: "BOARD", userId: "other" },
      clock,
    ),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  await expect(
    updateOwnProjectView(db, actor, { projectView: "BOARD" }, clock),
  ).rejects.toThrow(RangeError);
  expect(dependencies.update).not.toHaveBeenCalled();
});

test("sanitizes unexpected database errors for both methods", async () => {
  dependencies.findUnique.mockRejectedValue(new Error("Internal read detail"));
  dependencies.update.mockRejectedValue(new Error("Internal write detail"));
  const error = {
    code: "UNAVAILABLE",
    messageKey: "ProjectErrors.unavailable",
  };
  await expectReply(await GET(), 503, { error });
  await expectReply(await PATCH(request({ projectView: "BOARD" })), 503, {
    error,
  });
});
