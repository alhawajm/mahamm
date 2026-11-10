import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { PATCH } from "../../src/app/api/me/preferences/route";
import type { SessionIdentity } from "../../src/server/auth/identity";
import {
  PreferencesError,
  type updateOwnPreferences,
} from "../../src/server/services/preferences";

const dependencies = vi.hoisted(() => ({
  getActor: vi.fn<() => Promise<SessionIdentity | null>>(),
  updateOwnPreferences: vi.fn<typeof updateOwnPreferences>(),
}));
vi.mock("../../src/server/auth/auth", () => ({
  getActor: dependencies.getActor,
}));
vi.mock("../../src/server/db", () => ({ db: {} }));
vi.mock("../../src/server/services/preferences", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../src/server/services/preferences")
    >();
  return { ...actual, updateOwnPreferences: dependencies.updateOwnPreferences };
});
const actor: SessionIdentity = {
  id: "session-user",
  email: "fixture@example.invalid",
  nameEn: "Fixture",
  nameAr: null,
  role: "MEMBER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};

function request(
  body: unknown = { locale: "ar" },
  headers: Record<string, string> = {},
  url = "http://localhost:3000/api/me/preferences",
) {
  return new Request(url, {
    method: "PATCH",
    headers: {
      origin: new URL(url).origin,
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
async function expectFailure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  const body = await response.json();
  expect(body.error.code).toBe(code);
  expect(body.error.messageKey).toMatch(/^Preferences\.errors\./);
}
beforeEach(() => {
  vi.stubEnv("AUTH_URL", "http://localhost:3000");
  dependencies.getActor.mockReset().mockResolvedValue(actor);
  dependencies.updateOwnPreferences
    .mockReset()
    .mockResolvedValue({ locale: "ar", theme: "DARK" });
});
afterEach(() => vi.unstubAllEnvs());

describe("authenticated preference PATCH boundary", () => {
  test("uses the session actor and writes mirror cookies only after successful persistence", async () => {
    const response = await PATCH(request({ locale: "ar", theme: "DARK" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ locale: "ar", theme: "DARK" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(dependencies.updateOwnPreferences).toHaveBeenCalledWith(
      {},
      actor,
      { locale: "ar", theme: "DARK" },
      expect.objectContaining({ now: expect.any(Function) }),
    );
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toContain("NEXT_LOCALE=ar");
    expect(cookies[1]).toContain("MAHAMM_THEME=dark");
    for (const cookie of cookies) {
      expect(cookie).toContain("Path=/");
      expect(cookie).toContain("Max-Age=31536000");
      expect(cookie).toContain("SameSite=lax");
      expect(cookie).not.toContain("Secure");
    }
  });
  test("does not set cookies while the database update is pending", async () => {
    let finish: ((value: { locale: "ar"; theme: "LIGHT" }) => void) | undefined;
    dependencies.updateOwnPreferences.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = PATCH(request());
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    finish!({ locale: "ar", theme: "LIGHT" });
    expect((await pending).headers.getSetCookie()[1]).toContain(
      "MAHAMM_THEME=light",
    );
  });
  test("uses the configured public HTTPS origin and Secure cookies behind a proxy", async () => {
    vi.stubEnv("AUTH_URL", "https://mahamm.example.invalid/base");
    const response = await PATCH(
      request(
        { theme: "SYSTEM" },
        { origin: "https://mahamm.example.invalid" },
      ),
    );
    expect(response.status).toBe(200);
    for (const cookie of response.headers.getSetCookie())
      expect(cookie).toContain("Secure");
  });
  test("falls back to the request origin when AUTH_URL is unset", async () => {
    vi.stubEnv("AUTH_URL", undefined);
    expect((await PATCH(request())).status).toBe(200);
  });
  test.each<Record<string, string>>([
    { origin: "https://attacker.example.invalid" },
    { origin: "null" },
    { origin: "" },
    { origin: "http://localhost:3000/extra" },
    { "sec-fetch-site": "cross-site" },
  ])(
    "rejects missing, cross-origin or cross-site origin headers %#",
    async (headers) => {
      await expectFailure(
        await PATCH(request({ locale: "ar" }, headers)),
        403,
        "FORBIDDEN",
      );
      expect(dependencies.getActor).not.toHaveBeenCalled();
      expect(dependencies.updateOwnPreferences).not.toHaveBeenCalled();
    },
  );
  test("requires Origin even if fetch metadata reports same-origin", async () => {
    const input = request();
    input.headers.delete("origin");
    await expectFailure(await PATCH(input), 403, "FORBIDDEN");
  });
  test.each(["text/plain", "application/x-www-form-urlencoded", ""])(
    "requires JSON content type %j",
    async (contentType) => {
      await expectFailure(
        await PATCH(request({ locale: "ar" }, { "content-type": contentType })),
        415,
        "INVALID_INPUT",
      );
    },
  );
  test("accepts JSON charset and case-insensitive media type", async () => {
    expect(
      (
        await PATCH(
          request(
            { theme: "LIGHT" },
            { "content-type": "Application/JSON; charset=utf-8" },
          ),
        )
      ).status,
    ).toBe(200);
  });
  test.each(["1025", "-1", "nonsense"])(
    "rejects invalid or oversized declared length %j",
    async (contentLength) => {
      await expectFailure(
        await PATCH(
          request({ locale: "ar" }, { "content-length": contentLength }),
        ),
        413,
        "INVALID_INPUT",
      );
    },
  );
  test("limits the actual streamed bytes even without a declared length", async () => {
    const input = request();
    const oversized = new Request(input.url, {
      method: "PATCH",
      headers: input.headers,
      // Valid schema after JSON whitespace: only the byte limit can reject it.
      body: " ".repeat(2000) + JSON.stringify({ locale: "ar" }),
    });
    await expectFailure(await PATCH(oversized), 400, "INVALID_INPUT");
    expect(dependencies.updateOwnPreferences).not.toHaveBeenCalled();
  });
  test("rejects malformed JSON and absent bodies without calling the service", async () => {
    const input = request();
    const malformed = new Request(input.url, {
      method: "PATCH",
      headers: input.headers,
      body: '{"locale":',
    });
    await expectFailure(await PATCH(malformed), 400, "INVALID_INPUT");
    await expectFailure(
      await PATCH(
        new Request(input.url, { method: "PATCH", headers: input.headers }),
      ),
      400,
      "INVALID_INPUT",
    );
  });
  test.each([
    {},
    null,
    { locale: "fr" },
    { theme: "dark" },
    { locale: "ar", userId: "other-user" },
    { theme: "DARK", role: "ADMIN" },
  ])("rejects empty/invalid/privilege-bearing patches %#", async (body) => {
    await expectFailure(await PATCH(request(body)), 400, "INVALID_INPUT");
    expect(dependencies.updateOwnPreferences).not.toHaveBeenCalled();
  });
  test("denies anonymous callers without writing preferences or cookies", async () => {
    dependencies.getActor.mockResolvedValue(null);
    await expectFailure(await PATCH(request()), 401, "UNAUTHENTICATED");
    expect(dependencies.updateOwnPreferences).not.toHaveBeenCalled();
  });
  test.each([
    ["FORBIDDEN", 403],
    ["CONFLICT", 409],
  ] as const)("maps %s to %i without cookies", async (code, status) => {
    dependencies.updateOwnPreferences.mockRejectedValue(
      new PreferencesError(code),
    );
    await expectFailure(await PATCH(request()), status, code);
  });
  test("sanitizes unexpected failures and invalid server configuration", async () => {
    dependencies.updateOwnPreferences.mockRejectedValue(
      new Error("private database details"),
    );
    const response = await PATCH(request());
    expect(await response.clone().text()).not.toContain(
      "private database details",
    );
    await expectFailure(response, 503, "UNAVAILABLE");
    vi.stubEnv("AUTH_URL", "not a URL");
    await expectFailure(await PATCH(request()), 503, "UNAVAILABLE");
  });
});
