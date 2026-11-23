import { beforeEach, describe, expect, test, vi } from "vitest";
import { testEmailInput, testEmailResult } from "../../src/lib/test-email";
import { createGraphMailer } from "../../src/server/notify/graph-mailer";
import { getMailRuntime } from "../../src/server/notify/mail-runtime";

vi.mock("../../src/server/notify/graph-mailer", () => ({
  createGraphMailer: vi.fn(),
}));

const mailer = { send: vi.fn() };
const create = vi.mocked(createGraphMailer);

beforeEach(() => {
  create.mockReset().mockReturnValue(mailer);
});

describe("test email request and result", () => {
  test("accepts an acting account identity without accepting a recipient address", () => {
    expect(testEmailInput.parse({ actorId: "active-admin" })).toEqual({
      actorId: "active-admin",
    });
    expect(
      testEmailInput.safeParse({
        actorId: "active-admin",
        to: "peer@example.invalid",
      }).success,
    ).toBe(false);
    expect(testEmailInput.safeParse({}).success).toBe(false);
  });

  test.each(["accepted", "retryable", "rejected", "unknown"] as const)(
    "accepts status %s",
    (status) => {
      expect(testEmailResult.parse({ status })).toEqual({ status });
      expect(
        testEmailResult.safeParse({ status, content: "Unexpected" }).success,
      ).toBe(false);
    },
  );
});

describe("mail runtime", () => {
  test("normalizes the configured public origin for all email links", () => {
    const env = {
      NODE_ENV: "production",
      AUTH_URL: " https://mahamm.example.invalid/ ",
    };
    expect(getMailRuntime(env)).toEqual({
      appOrigin: "https://mahamm.example.invalid",
      mailer,
    });
    expect(create).toHaveBeenCalledWith(env);
  });

  test.each([
    { AUTH_TEST_MODE: "1", AUTH_URL: "https://mahamm.example.invalid" },
    { AUTH_URL: "" },
    { AUTH_URL: "malformed" },
    { AUTH_URL: "https://account:password@mahamm.example.invalid" },
    { AUTH_URL: "https://mahamm.example.invalid/child" },
    { AUTH_URL: "https://mahamm.example.invalid/?child=1" },
    { AUTH_URL: "https://mahamm.example.invalid/#child" },
    { AUTH_URL: "http://mahamm.example.invalid" },
    { NODE_ENV: "production", AUTH_URL: "http://localhost:3000" },
  ])("declines to configure an invalid or fixture runtime %#", (env) => {
    expect(getMailRuntime(env)).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  test("permits a development loopback origin without assuming Graph is configured", () => {
    const env = { NODE_ENV: "development", AUTH_URL: "http://localhost:3000" };
    expect(getMailRuntime(env)?.appOrigin).toBe("http://localhost:3000");
    create.mockReturnValue(null);
    expect(getMailRuntime(env)).toBeNull();
  });
});
