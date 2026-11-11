import type { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  createHealthDatabase,
  getHealthDatabase,
} from "../../src/server/health-database";
import { getHealth } from "../../src/server/services/health";

const dependencies = vi.hoisted(() => ({
  configuration: vi.fn(),
  query: vi.fn<(sql: string) => Promise<unknown>>(),
  end: vi.fn<() => Promise<void>>(),
  pool: undefined as EventEmitter | undefined,
}));
vi.mock("server-only", () => ({}));
vi.mock("pg", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    Pool: class extends EventEmitter {
      constructor(configuration: unknown) {
        super();
        dependencies.configuration(configuration);
        dependencies.pool = this;
      }
      query(sql: string) {
        return dependencies.query(sql);
      }
      end() {
        return dependencies.end();
      }
    },
  };
});
const cache = globalThis as unknown as { mahammHealthDatabase?: unknown };
const fixtureUrl = "postgresql://health:fixture@127.0.0.1:5549/health_fixture";
beforeEach(() => {
  delete cache.mahammHealthDatabase;
  dependencies.configuration.mockReset();
  dependencies.query.mockReset().mockResolvedValue([]);
  dependencies.end.mockReset().mockResolvedValue(undefined);
  dependencies.pool = undefined;
  vi.stubEnv("DATABASE_URL", fixtureUrl);
});
afterEach(() => {
  delete cache.mahammHealthDatabase;
  vi.unstubAllEnvs();
});

describe("dedicated bounded health connectivity", () => {
  test("owns one connection and separate connection/query deadlines", async () => {
    const health = createHealthDatabase(fixtureUrl);
    expect(dependencies.configuration).toHaveBeenCalledWith({
      connectionString: fixtureUrl,
      max: 1,
      connectionTimeoutMillis: 5000,
      query_timeout: 5000,
    });
    await health.check();
    expect(dependencies.query).toHaveBeenCalledExactlyOnceWith("SELECT 1");
    await health.close();
    expect(dependencies.end).toHaveBeenCalledOnce();
  });
  test("creates no pool until requested and reuses the health pool across checks", async () => {
    expect(dependencies.configuration).not.toHaveBeenCalled();
    const first = getHealthDatabase();
    const second = getHealthDatabase();
    expect(first).toBe(second);
    await first.check();
    await second.check();
    expect(dependencies.configuration).toHaveBeenCalledOnce();
    expect(dependencies.query).toHaveBeenCalledTimes(2);
  });
  test("fails closed with missing configuration before creating a pool", () => {
    vi.stubEnv("DATABASE_URL", undefined);
    expect(() => getHealthDatabase()).toThrow("DATABASE_URL is required.");
    expect(dependencies.configuration).not.toHaveBeenCalled();
  });
  test("handles idle pool errors without exposing diagnostics", async () => {
    const health = createHealthDatabase(fixtureUrl);
    const diagnostic = new Error("private provider diagnostic must not escape");
    const log = vi.spyOn(console, "error");
    try {
      expect(() => dependencies.pool?.emit("error", diagnostic)).not.toThrow();
      dependencies.query.mockRejectedValue(diagnostic);
      expect(await getHealth(health)).toEqual({ status: "unavailable" });
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      await health.close();
    }
  });
});
