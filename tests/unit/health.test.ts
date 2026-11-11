import { describe, expect, test, vi } from "vitest";
import {
  getHealth,
  type HealthDatabase,
} from "../../src/server/services/health";

describe("database-backed public readiness", () => {
  test("probes connectivity with a parameter-free SELECT rather than reading company data", async () => {
    const query = vi.fn().mockResolvedValue([{ "?column?": 1 }]);
    const database: HealthDatabase = { check: query };
    expect(await getHealth(database)).toEqual({ status: "ok" });
    expect(query).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledWith();
  });
  test("reveals no database details when the connectivity probe fails", async () => {
    const query = vi
      .fn()
      .mockRejectedValue(new Error("private PostgreSQL connection details"));
    expect(await getHealth({ check: query })).toEqual({
      status: "unavailable",
    });
  });
});
