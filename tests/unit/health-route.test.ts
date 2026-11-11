import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET } from "../../src/app/api/health/route";
import type { getHealth } from "../../src/server/services/health";

const dependencies = vi.hoisted(() => ({
  getHealth: vi.fn<typeof getHealth>(),
  getHealthDatabase: vi.fn(() => ({})),
}));
vi.mock("../../src/server/services/health", () => ({
  getHealth: dependencies.getHealth,
}));
vi.mock("../../src/server/health-database", () => ({
  getHealthDatabase: dependencies.getHealthDatabase,
}));
beforeEach(() => {
  dependencies.getHealth.mockReset().mockResolvedValue({ status: "ok" });
  dependencies.getHealthDatabase.mockReset().mockReturnValue({});
});
describe("anonymous health GET", () => {
  test("returns uncached readiness only after the database probe succeeds", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(await response.json()).toEqual({ status: "ok" });
    expect(dependencies.getHealth).toHaveBeenCalledWith({});
  });
  test("returns503 when connectivity is unavailable", async () => {
    dependencies.getHealth.mockResolvedValue({ status: "unavailable" });
    const response = await GET();
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "unavailable" });
  });
  test("sanitizes unexpected initialization failures without stack or credentials", async () => {
    dependencies.getHealthDatabase.mockImplementation(() => {
      throw new Error("private credentials and query details");
    });
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "unavailable" });
    expect(dependencies.getHealth).not.toHaveBeenCalled();
  });
});
