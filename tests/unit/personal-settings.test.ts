import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GET, PATCH } from "../../src/app/api/me/settings/route";
import {
  personalSettingsActorHeader,
  personalSettingsPatchSchema,
  personalSettingsSchema,
  type PersonalSettings,
} from "../../src/lib/personal-settings";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type {
  getOwnPersonalSettings,
  updateOwnPersonalSettings,
} from "../../src/server/services/personal-settings";
import { TaskError } from "../../src/server/services/task-transaction";

const dependencies = vi.hoisted(() => ({
  getActor: vi.fn<() => Promise<SessionIdentity | null>>(),
  read: vi.fn<typeof getOwnPersonalSettings>(),
  update: vi.fn<typeof updateOwnPersonalSettings>(),
}));
vi.mock("../../src/server/auth/auth", () => ({
  getActor: dependencies.getActor,
}));
vi.mock("../../src/server/db", () => ({ db: {} }));
vi.mock("../../src/server/services/personal-settings", () => ({
  getOwnPersonalSettings: dependencies.read,
  updateOwnPersonalSettings: dependencies.update,
}));

const actor: SessionIdentity = {
  id: "settings-member",
  email: "member@example.invalid",
  nameEn: "Fixture",
  nameAr: null,
  role: "MEMBER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const saved: PersonalSettings = {
  profile: { nameEn: "Fixture", nameAr: null, department: null },
  digestEnabled: true,
  digestTime: "07:30",
  quietStart: "19:00",
  quietEnd: "07:00",
};

const origin = "http://localhost:3000";
const url = `${origin}/api/me/settings`;

function request(
  method: "GET" | "PATCH",
  overrides?: {
    headers?: HeadersInit;
    body?: string;
    search?: string;
  },
) {
  const headers = new Headers({
    [personalSettingsActorHeader]: actor.id,
    origin,
    "content-type": "application/json",
  });
  for (const [name, value] of new Headers(overrides?.headers))
    headers.set(name, value);
  return new Request(url + (overrides?.search ?? ""), {
    method,
    headers,
    body:
      method === "PATCH"
        ? (overrides?.body ?? '{"digestTime":"07:30"}')
        : undefined,
  });
}

async function expectFailure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    error: { code, messageKey: expect.stringMatching(/^TaskErrors\./) },
  });
}

describe("personal settings contract", () => {
  test("accepts the complete profile projection and precise time boundaries", () => {
    expect(personalSettingsSchema.parse(saved)).toEqual(saved);
    expect(
      personalSettingsPatchSchema.parse({
        digestEnabled: false,
        digestTime: "00:00",
        quietStart: "23:59",
        quietEnd: "00:00",
      }),
    ).toEqual({
      digestEnabled: false,
      digestTime: "00:00",
      quietStart: "23:59",
      quietEnd: "00:00",
    });
    expect(personalSettingsPatchSchema.parse({ digestEnabled: false })).toEqual(
      { digestEnabled: false },
    );
  });

  test.each([
    null,
    {},
    { digestEnabled: undefined },
    { digestEnabled: "false" },
    { digestTime: "7:30" },
    { digestTime: "07:30:00" },
    { digestTime: "07:30\n" },
    { quietStart: "24:00" },
    { quietEnd: "19:60" },
    { profile: { nameEn: "Override" } },
    { digestEnabled: false, departmentId: "target" },
    { digestEnabled: false, role: "ADMIN" },
    { digestEnabled: false, userId: "target" },
  ])("rejects invalid, empty or out-of-scope input %#", (patch) => {
    expect(personalSettingsPatchSchema.safeParse(patch).success).toBe(false);
  });
});

describe("account-bound personal settings API", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_URL", origin);
    dependencies.getActor.mockReset().mockResolvedValue(actor);
    dependencies.read.mockReset().mockResolvedValue(saved);
    dependencies.update.mockReset().mockResolvedValue(saved);
  });
  afterEach(() => vi.unstubAllEnvs());

  test("reads the authenticated account only with no caches or preference cookies", async () => {
    const result = await GET(request("GET"));
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(result.headers.get("set-cookie")).toBeNull();
    expect(await result.json()).toEqual(saved);
    expect(dependencies.read).toHaveBeenCalledExactlyOnceWith({}, actor);
  });

  test("writes a validated patch and passes the isolated fixture request clock", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AUTH_TEST_MODE", "1");
    vi.stubEnv("DATABASE_URL", "postgresql://127.0.0.1/fixture_test");
    const now = "2026-10-28T07:00:00.000Z";
    const result = await PATCH(
      request("PATCH", {
        headers: {
          "x-mahamm-test-now": now,
        },
      }),
    );
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual(saved);
    expect(dependencies.update).toHaveBeenCalledExactlyOnceWith(
      {},
      actor,
      { digestTime: "07:30" },
      expect.any(Object),
    );
    expect(dependencies.update.mock.calls[0][3].now().toISOString()).toEqual(
      now,
    );
  });

  test.each([
    ["GET", GET],
    ["PATCH", PATCH],
  ] as const)(
    "%s rejects anonymous, missing/stale account bindings and URL targets",
    async (method, handler) => {
      dependencies.getActor.mockResolvedValueOnce(null);
      await expectFailure(
        await handler(request(method)),
        401,
        "UNAUTHENTICATED",
      );
      const unbound = request(method);
      unbound.headers.delete(personalSettingsActorHeader);
      await expectFailure(await handler(unbound), 403, "FORBIDDEN");
      await expectFailure(
        await handler(
          request(method, {
            headers: { [personalSettingsActorHeader]: "previous-account" },
          }),
        ),
        403,
        "FORBIDDEN",
      );
      await expectFailure(
        await handler(request(method, { search: "?userId=another-account" })),
        400,
        "INVALID_INPUT",
      );
      expect(dependencies.read).not.toHaveBeenCalled();
      expect(dependencies.update).not.toHaveBeenCalled();
    },
  );

  test.each([
    [{ origin: "https://other.example.invalid" }, 403, "FORBIDDEN"],
    [{ "sec-fetch-site": "cross-site" }, 403, "FORBIDDEN"],
    [{ "content-type": "text/plain" }, 415, "INVALID_INPUT"],
    [{ "content-length": "65537" }, 413, "INVALID_INPUT"],
  ] as const)(
    "rejects unsafe transport before writes %#",
    async (headers, status, code) => {
      await expectFailure(
        await PATCH(request("PATCH", { headers })),
        status,
        code,
      );
      expect(dependencies.update).not.toHaveBeenCalled();
    },
  );

  test.each([
    ['{"digestTime":', 400],
    ['{"digestEnabled":false,"profile":{"nameEn":"Forged"}}', 400],
    [" ".repeat(65_537), 413],
  ] as const)(
    "rejects invalid content or excessive actual body bytes %#",
    async (body, status) => {
      await expectFailure(
        await PATCH(request("PATCH", { body })),
        status,
        "INVALID_INPUT",
      );
      expect(dependencies.update).not.toHaveBeenCalled();
    },
  );

  test("sanitizes service errors without revealing unexpected error contents", async () => {
    dependencies.read.mockRejectedValueOnce(
      new Error("Private database diagnostics"),
    );
    dependencies.update.mockRejectedValueOnce(new TaskError("FORBIDDEN"));
    await expectFailure(await GET(request("GET")), 503, "UNAVAILABLE");
    await expectFailure(await PATCH(request("PATCH")), 403, "FORBIDDEN");
  });
});
