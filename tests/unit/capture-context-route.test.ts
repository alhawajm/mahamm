import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GET, runtime } from "../../src/app/api/capture/context/route";
import type { CaptureContextDto } from "../../src/lib/capture-context";
import {
  captureReplayHeaders,
  captureReplayVersionHeader,
} from "../../src/lib/capture-replay";
import { systemClock } from "../../src/lib/clock";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type { getCaptureContext } from "../../src/server/services/capture-context";
import { TaskError } from "../../src/server/services/task-transaction";
import en from "../../messages/en.json";
import ar from "../../messages/ar.json";

const dependencies = vi.hoisted(() => ({
  actor: vi.fn<() => Promise<SessionIdentity | null>>(),
  context: vi.fn<typeof getCaptureContext>(),
  databaseAccess: vi.fn(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: dependencies.actor }));
vi.mock("../../src/server/services/capture-context", () => ({
  getCaptureContext: dependencies.context,
}));
vi.mock("../../src/server/db", () => ({
  get db() {
    dependencies.databaseAccess();
    return {};
  },
}));
const actor: SessionIdentity = {
  id: "capture-route-actor",
  email: "fixture@example.invalid",
  nameEn: "Ali",
  nameAr: "علي",
  role: "MEMBER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const dto: CaptureContextDto = {
  currentUserId: actor.id,
  now: "2026-10-28T07:00:00.000Z",
  today: "2026-10-28",
  users: [{ id: actor.id, nameEn: "Ali", nameAr: "علي", workloadCount: 0 }],
  projects: [],
  holidays: [],
  undoWindowSeconds: 5,
};
const request = (search = "") =>
  new Request(`http://localhost:3000/api/capture/context${search}`);
async function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  const body = await response.json();
  expect(body).toEqual({
    error: { code, messageKey: expect.stringMatching(/^CaptureErrors\./) },
  });
  const key = body.error.messageKey.split(
    ".",
  )[1] as keyof typeof en.CaptureErrors;
  expect(en.CaptureErrors[key]).toBeTypeOf("string");
  expect(ar.CaptureErrors[key]).toMatch(/\p{Script=Arabic}/u);
  return body;
}
beforeEach(() => {
  vi.clearAllMocks();
  dependencies.actor.mockReset().mockResolvedValue(actor);
  dependencies.context.mockReset().mockResolvedValue(dto);
});
afterEach(() => vi.restoreAllMocks());

describe("capture context HTTP boundary", () => {
  test("GET uses only the authenticated actor and injected clock, returning strict uncached output", async () => {
    expect(runtime).toBe("nodejs");
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get(captureReplayVersionHeader)).toBe("1");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(await response.json()).toEqual(dto);
    expect(dependencies.context).toHaveBeenCalledWith({}, actor, systemClock);
    expect(dependencies.databaseAccess).toHaveBeenCalledOnce();
  });

  test("anonymous requests fail before importing the database or choosing any actor", async () => {
    dependencies.actor.mockResolvedValue(null);
    await failure(
      await GET(request("?actorId=someone-else")),
      401,
      "UNAUTHENTICATED",
    );
    expect(dependencies.context).not.toHaveBeenCalled();
    expect(dependencies.databaseAccess).not.toHaveBeenCalled();
  });

  test("a mounted composer cannot load the replacement account's capture context", async () => {
    const previous = request();
    previous.headers.set(captureReplayHeaders.actor, "previous-account");
    await failure(await GET(previous), 403, "FORBIDDEN");
    expect(dependencies.context).not.toHaveBeenCalled();
    expect(dependencies.databaseAccess).not.toHaveBeenCalled();
  });

  test.each([
    "?actorId=other",
    "?currentUserId=other",
    "?role=ADMIN",
    "?userId=other",
    "?unused=value",
  ])("rejects submitted query selector %s", async (query) => {
    await failure(await GET(request(query)), 400, "INVALID_INPUT");
    expect(dependencies.context).not.toHaveBeenCalled();
    expect(dependencies.databaseAccess).not.toHaveBeenCalled();
  });

  test.each([
    ["INVALID_INPUT", 400],
    ["UNAUTHENTICATED", 401],
    ["FORBIDDEN", 403],
    ["CONFLICT", 409],
    ["UNAVAILABLE", 503],
  ] as const)(
    "maps service %s to translated HTTP%s without additional data",
    async (code, status) => {
      dependencies.context.mockRejectedValueOnce(new TaskError(code));
      await failure(await GET(request()), status, code);
    },
  );

  test.each([
    { roles: ["ADMIN"] },
    {
      users: [{ ...dto.users[0], email: "must-stay-internal@example.invalid" }],
    },
    { users: [{ ...dto.users[0], microsoftOid: "internal-identity" }] },
    { today: "2026-10-27" },
    { undoWindowSeconds: 2_147_484 },
  ])("invalid or excessive DTO fields fail safely %#", async (patch) => {
    dependencies.context.mockResolvedValueOnce({
      ...dto,
      ...patch,
    } as CaptureContextDto);
    const body = await failure(await GET(request()), 503, "UNAVAILABLE");
    expect(JSON.stringify(body)).not.toMatch(
      /internal-identity|must-stay-internal/,
    );
  });

  test.each([
    new TaskError("NOT_FOUND"),
    new TaskError("WIP_LIMIT"),
    new Error("Private task and database details"),
  ])("unexpected lookup failures remain generic %#", async (error) => {
    dependencies.context.mockRejectedValueOnce(error);
    expect(await failure(await GET(request()), 503, "UNAVAILABLE")).toEqual({
      error: { code: "UNAVAILABLE", messageKey: "CaptureErrors.unavailable" },
    });
  });
});
