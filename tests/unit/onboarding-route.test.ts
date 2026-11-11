import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST } from "../../src/app/api/me/onboarding/route";
import type { SessionIdentity } from "../../src/server/auth/identity";
import {
  OnboardingError,
  type completeOwnOnboarding,
  type OnboardingErrorCode,
} from "../../src/server/services/onboarding";

const dependencies = vi.hoisted(() => ({
  getActor: vi.fn<() => Promise<SessionIdentity | null>>(),
  completeOwnOnboarding: vi.fn<typeof completeOwnOnboarding>(),
}));
vi.mock("../../src/server/auth/auth", () => ({
  getActor: dependencies.getActor,
}));
vi.mock("../../src/server/db", () => ({ db: {} }));
vi.mock("../../src/server/services/onboarding", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../src/server/services/onboarding")
  >()),
  completeOwnOnboarding: dependencies.completeOwnOnboarding,
}));
const actor: SessionIdentity = {
  id: "onboarding-route-self",
  email: "onboarding@example.invalid",
  nameEn: "Fixture",
  nameAr: null,
  role: "MEMBER",
  active: true,
  locale: "ar",
  theme: "DARK",
};
const completed = new Date("2026-10-28T07:00:00.000Z");
function request(body: unknown = {}, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/me/onboarding", {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
async function failure(
  response: Response,
  status: number,
  code: OnboardingErrorCode,
) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(await response.json()).toEqual({
    error: {
      code,
      messageKey: `Onboarding.errors.${
        {
          INVALID_INPUT: "invalidInput",
          UNAUTHENTICATED: "unauthenticated",
          FORBIDDEN: "forbidden",
          CONFLICT: "conflict",
          UNAVAILABLE: "unavailable",
        }[code]
      }`,
    },
  });
}
beforeEach(() => {
  vi.stubEnv("AUTH_URL", "http://localhost:3000");
  dependencies.getActor.mockReset().mockResolvedValue(actor);
  dependencies.completeOwnOnboarding
    .mockReset()
    .mockResolvedValue({ onboardedAt: completed });
});
afterEach(() => vi.unstubAllEnvs());

describe("same-origin onboarding POST", () => {
  test("uses only the active session actor and returns an uncached completion timestamp", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      onboardedAt: completed.toISOString(),
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(dependencies.completeOwnOnboarding).toHaveBeenCalledWith(
      {},
      actor,
      {},
      expect.objectContaining({ now: expect.any(Function) }),
    );
  });
  test.each<Record<string, string>>([
    { origin: "https://attacker.example.invalid" },
    { origin: "null" },
    { origin: "" },
    { origin: "http://localhost:3000/extra" },
    { "sec-fetch-site": "cross-site" },
  ])("rejects invalid origins before auth or writes %#", async (headers) => {
    await failure(await POST(request({}, headers)), 403, "FORBIDDEN");
    expect(dependencies.getActor).not.toHaveBeenCalled();
    expect(dependencies.completeOwnOnboarding).not.toHaveBeenCalled();
  });
  test("requires Origin even if the browser reports same-origin", async () => {
    const input = request({}, { "sec-fetch-site": "same-origin" });
    input.headers.delete("origin");
    await failure(await POST(input), 403, "FORBIDDEN");
  });
  test("honors a configured HTTPS public origin behind a proxy", async () => {
    vi.stubEnv("AUTH_URL", "https://mahamm.example.invalid/base");
    expect(
      (await POST(request({}, { origin: "https://mahamm.example.invalid" })))
        .status,
    ).toBe(200);
  });
  test("uses the request origin when AUTH_URL is absent", async () => {
    vi.stubEnv("AUTH_URL", undefined);
    expect((await POST(request())).status).toBe(200);
  });
  test.each(["text/plain", "application/x-www-form-urlencoded", ""])(
    "requires JSON: %j",
    async (type) => {
      await failure(
        await POST(request({}, { "content-type": type })),
        415,
        "INVALID_INPUT",
      );
    },
  );
  test("accepts JSON media type case and charset", async () => {
    expect(
      (
        await POST(
          request({}, { "content-type": "Application/JSON; charset=utf-8" }),
        )
      ).status,
    ).toBe(200);
  });
  test.each(["1025", "-1", "bad"])(
    "rejects oversized or malformed declared lengths %j",
    async (length) => {
      await failure(
        await POST(request({}, { "content-length": length })),
        413,
        "INVALID_INPUT",
      );
      expect(dependencies.completeOwnOnboarding).not.toHaveBeenCalled();
    },
  );
  test("limits streamed bytes even if content-length is absent", async () => {
    const input = request();
    const oversized = new Request(input.url, {
      method: "POST",
      headers: input.headers,
      body: " ".repeat(1025) + "{}",
    });
    await failure(await POST(oversized), 400, "INVALID_INPUT");
    expect(dependencies.completeOwnOnboarding).not.toHaveBeenCalled();
  });
  test.each([
    null,
    [],
    "",
    { userId: "other" },
    { onboardedAt: completed.toISOString() },
    { locale: "ar" },
    { role: "ADMIN" },
  ])(
    "rejects nonempty or invalid payloads without service writes %#",
    async (body) => {
      await failure(await POST(request(body)), 400, "INVALID_INPUT");
      expect(dependencies.completeOwnOnboarding).not.toHaveBeenCalled();
    },
  );
  test("rejects missing, malformed, and invalid UTF-8 bodies", async () => {
    const input = request();
    for (const body of [undefined, "{", new Uint8Array([0xc3, 0x28])]) {
      await failure(
        await POST(
          new Request(input.url, {
            method: "POST",
            headers: input.headers,
            body,
          }),
        ),
        400,
        "INVALID_INPUT",
      );
    }
    expect(dependencies.completeOwnOnboarding).not.toHaveBeenCalled();
  });
  test("denies anonymous callers", async () => {
    dependencies.getActor.mockResolvedValue(null);
    await failure(await POST(request()), 401, "UNAUTHENTICATED");
    expect(dependencies.completeOwnOnboarding).not.toHaveBeenCalled();
  });
  test.each([
    ["FORBIDDEN", 403],
    ["CONFLICT", 409],
  ] as const)("maps service %s to %i", async (code, status) => {
    dependencies.completeOwnOnboarding.mockRejectedValue(
      new OnboardingError(code),
    );
    await failure(await POST(request()), status, code);
  });
  test("sanitizes unexpected failures and invalid deployment configuration", async () => {
    dependencies.completeOwnOnboarding.mockRejectedValue(
      new Error("private database details"),
    );
    const response = await POST(request());
    expect(await response.clone().text()).not.toContain(
      "private database details",
    );
    await failure(response, 503, "UNAVAILABLE");
    vi.stubEnv("AUTH_URL", "not a URL");
    await failure(await POST(request()), 503, "UNAVAILABLE");
  });
});
