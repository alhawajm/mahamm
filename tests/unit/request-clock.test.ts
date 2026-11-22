import { describe, expect, test } from "vitest";
import { systemClock } from "../../src/lib/clock";
import { requestClock } from "../../src/server/request-clock";

const time = "2026-10-28T07:00:00.000Z";
const request = new Headers({ "x-mahamm-test-now": time });
const fixture = {
  NODE_ENV: "development",
  AUTH_TEST_MODE: "1",
  DATABASE_URL: "postgresql://localhost:5433/mahamm_test",
} as const satisfies NodeJS.ProcessEnv;

describe("fixture request clock", () => {
  test("reads an exact instant from a development fixture request", () => {
    expect(requestClock(request, fixture).now().toISOString()).toBe(time);
  });

  test.each([
    { NODE_ENV: "production" },
    { AUTH_TEST_MODE: "0" },
    { DATABASE_URL: "postgresql://localhost/mahamm" },
    { DATABASE_URL: "https://localhost/mahamm_test" },
    { DATABASE_URL: "unusable" },
  ] as const)(
    "uses the normal clock outside an isolated fixture %#",
    (changes) => {
      expect(requestClock(request, { ...fixture, ...changes })).toBe(
        systemClock,
      );
    },
  );

  test.each(["", "2026-02-30T07:00:00.000Z", "yesterday"])(
    "ignores an invalid fixture instant %j",
    (value) => {
      expect(
        requestClock(new Headers({ "x-mahamm-test-now": value }), fixture),
      ).toBe(systemClock);
    },
  );
});
