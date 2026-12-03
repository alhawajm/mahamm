import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GET } from "../../src/app/api/overview/dashboard/route";
import { overviewAttentionActorHeader } from "../../src/lib/overview-attention";
import type {
  OverviewDashboardData,
  OverviewTileData,
} from "../../src/lib/overview-dashboard";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type {
  readOverviewDashboard,
  readOverviewTile,
} from "../../src/server/services/overview-dashboard";
import { TaskError } from "../../src/server/services/task-transaction";

const mocks = vi.hoisted(() => ({
  actor: vi.fn<() => Promise<SessionIdentity | null>>(),
  dashboard: vi.fn<typeof readOverviewDashboard>(),
  tile: vi.fn<typeof readOverviewTile>(),
  databaseAccess: vi.fn(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.actor }));
vi.mock("../../src/server/services/overview-dashboard", () => ({
  readOverviewDashboard: mocks.dashboard,
  readOverviewTile: mocks.tile,
}));
vi.mock("../../src/server/db", () => ({
  get db() {
    mocks.databaseAccess();
    return {};
  },
}));

const actor: SessionIdentity = {
  id: "overview-manager",
  email: "manager@example.invalid",
  nameEn: "Fixture",
  nameAr: null,
  role: "MANAGER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const snapshot = {
  actorId: actor.id,
  today: "2026-10-28",
  updatedAt: "2026-10-28T07:00:00.000Z",
};
const dashboard: OverviewDashboardData = {
  ...snapshot,
  tiles: {
    doneThisWeek: 0,
    priorFourWeekAverage: 0,
    onTime: { onTime: 0, completed: 0, rate: null },
    lateNow: 0,
    blockedNow: 0,
  },
  completedByWeek: [],
  projects: [],
  upcomingEvents: [],
  workload: { limit: 6, people: [] },
  supplementalAttention: [],
};
const tile: OverviewTileData = { ...snapshot, tile: "onTime", tasks: [] };

function request(query = "", id = actor.id) {
  return new Request(`http://localhost:3000/api/overview/dashboard${query}`, {
    headers: {
      [overviewAttentionActorHeader]: id,
      "x-mahamm-test-now": snapshot.updatedAt,
    },
  });
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("AUTH_TEST_MODE", "1");
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/overview_route_test");
  mocks.actor.mockReset().mockResolvedValue(actor);
  mocks.dashboard.mockReset().mockResolvedValue(dashboard);
  mocks.tile.mockReset().mockResolvedValue(tile);
  mocks.databaseAccess.mockReset();
});
afterEach(vi.unstubAllEnvs);

test("reads the selected dashboard payload and prevents caching", async () => {
  for (const [query, body] of [
    ["", dashboard],
    ["?tile=onTime", tile],
  ] as const) {
    const response = await GET(request(query));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(body);
  }
  expect(mocks.dashboard.mock.calls[0]?.[2].now().toISOString()).toBe(
    snapshot.updatedAt,
  );
  expect(mocks.tile.mock.calls[0]?.[2]).toBe("onTime");
  expect(mocks.tile.mock.calls[0]?.[3].now().toISOString()).toBe(
    snapshot.updatedAt,
  );
});

test("rejects malformed tile filters and mismatched sessions before data access", async () => {
  for (const query of [
    "?tile=all",
    "?tile=",
    "?tile=done&tile=late",
    "?actor=another",
  ]) {
    expect((await GET(request(query))).status).toBe(400);
  }
  expect((await GET(request("", "previous-account"))).status).toBe(403);
  mocks.actor.mockResolvedValueOnce(null);
  expect((await GET(request())).status).toBe(401);
  expect(mocks.databaseAccess).not.toHaveBeenCalled();
  expect(mocks.dashboard).not.toHaveBeenCalled();
  expect(mocks.tile).not.toHaveBeenCalled();
});

test("translates management permission changes into an uncached forbidden response", async () => {
  mocks.dashboard.mockRejectedValueOnce(new TaskError("FORBIDDEN"));
  const response = await GET(request());
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
});
