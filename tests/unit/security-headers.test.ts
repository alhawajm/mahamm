import { NextRequest } from "next/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { proxy } from "../../src/proxy";

afterEach(() => vi.unstubAllEnvs());

function request(
  url = "https://mahamm.example/sign-in",
  headers?: HeadersInit,
) {
  return proxy(new NextRequest(url, { headers }));
}

describe("production security headers", () => {
  test("uses a fresh unpredictable nonce and forwards the same policy to rendering", () => {
    vi.stubEnv("NODE_ENV", "production");
    const first = request();
    const nonce = first.headers.get("x-middleware-request-x-nonce");
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{32}$/);
    expect(request().headers.get("x-middleware-request-x-nonce")).not.toBe(
      nonce,
    );
    const policy = first.headers.get("content-security-policy");
    expect(policy).toContain(
      `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    );
    expect(policy).toBe(
      first.headers.get("x-middleware-request-content-security-policy"),
    );
    expect(
      policy
        ?.split(";")
        .find((directive) => directive.trim().startsWith("script-src")),
    ).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(policy).toContain("font-src 'self'");
    expect(policy).toContain("connect-src 'self';");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain("google");
  });

  test("replaces attacker-supplied nonce and policy while preserving unrelated request headers", () => {
    const response = request(undefined, {
      "x-nonce": "attacker",
      "Content-Security-Policy": "script-src * 'unsafe-inline'",
      "Accept-Language": "ar",
    });
    expect(response.headers.get("x-middleware-request-x-nonce")).not.toBe(
      "attacker",
    );
    expect(response.headers.get("content-security-policy")).not.toContain(
      "script-src *",
    );
    expect(response.headers.get("x-middleware-request-accept-language")).toBe(
      "ar",
    );
  });

  test("adds frame, MIME and referrer protections to API responses too", () => {
    const headers = request("https://mahamm.example/api/health").headers;
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(headers.get("x-frame-options")).toBe("DENY");
  });

  test("permits same-origin worker imports only on the service-worker response", () => {
    vi.stubEnv("NODE_ENV", "production");
    const worker = request("https://mahamm.example/sw.js").headers;
    expect(worker.get("content-security-policy")).toContain(
      "script-src 'self';",
    );
    expect(worker.get("content-security-policy")).not.toContain(
      "'strict-dynamic'",
    );
    expect(
      worker
        .get("content-security-policy")
        ?.split(";")
        .find((directive) => directive.trim().startsWith("script-src")),
    ).not.toContain("unsafe-");
    expect(
      request("https://mahamm.example/capture-queue.js").headers.get(
        "content-security-policy",
      ),
    ).toContain("'strict-dynamic'");
    expect(request().headers.get("content-security-policy")).toContain(
      "'strict-dynamic'",
    );
  });

  test.each([
    ["production", "https://mahamm.example/", undefined, true],
    ["production", "http://internal:3000/", "https", true],
    ["production", "http://localhost:3000/", undefined, false],
    ["development", "https://mahamm.example/", undefined, false],
    ["test", "https://mahamm.example/", undefined, false],
  ] as const)(
    "HSTS and upgrade requests: %s %s forwarded=%s",
    (mode, url, forwarded, expected) => {
      vi.stubEnv("NODE_ENV", mode);
      const response = request(
        url,
        forwarded ? { "x-forwarded-proto": forwarded } : undefined,
      );
      expect(response.headers.has("strict-transport-security")).toBe(expected);
      expect(
        response.headers
          .get("content-security-policy")
          ?.includes("upgrade-insecure-requests"),
      ).toBe(expected);
    },
  );

  test("permits eval and WebSockets only in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    const development = request().headers.get("content-security-policy");
    expect(development).toContain("'unsafe-eval'");
    expect(development).toContain("connect-src 'self' ws: wss:");
    vi.stubEnv("NODE_ENV", "production");
    const production = request().headers.get("content-security-policy");
    expect(production).not.toContain("'unsafe-eval'");
    expect(production).not.toContain("ws:");
  });
});
