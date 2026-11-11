import { describe, expect, test, vi } from "vitest";
import {
  getHealth,
  type HealthDatabase,
} from "../../src/server/services/health";

describe("database-backed public readiness", () => {
  test("probes connectivity with a parameter-free SELECT rather than reading company data", async () => {
    const query = vi.fn().mockResolvedValue([{ "?column?": 1 }]);
    const database = { $queryRaw: query } as unknown as HealthDatabase;
    expect(await getHealth(database)).toEqual({ status: "ok" });
    const call = query.mock.calls[0];
    expect(call).toHaveLength(1);
    expect([...call[0]]).toEqual(["SELECT 1"]);
  });
  test("reveals no database details when the connectivity probe fails", async () => {
    const query = vi
      .fn()
      .mockRejectedValue(new Error("private PostgreSQL connection details"));
    expect(
      await getHealth({ $queryRaw: query } as unknown as HealthDatabase),
    ).toEqual({ status: "unavailable" });
  });
});
