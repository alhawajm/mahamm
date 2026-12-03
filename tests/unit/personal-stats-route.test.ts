import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { GET } from "../../src/app/api/stats/[userId]/route";
import {
  personalStatsActorHeader,
  type PersonalStatsData,
} from "../../src/lib/personal-stats";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type { readPersonalStats } from "../../src/server/services/personal-stats";
import { TaskError } from "../../src/server/services/task-transaction";

const mocks = vi.hoisted(() => ({
  actor: vi.fn<() => Promise<SessionIdentity | null>>(),
  stats: vi.fn<typeof readPersonalStats>(),
  databaseAccess: vi.fn(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.actor }));
vi.mock("../../src/server/services/personal-stats", () => ({
  readPersonalStats: mocks.stats,
}));
vi.mock("../../src/server/db", () => ({
  get db() {
    mocks.databaseAccess();
    return {};
  },
}));

const actor: SessionIdentity = {
  id: "stats-manager",
  email: "manager@example.invalid",
  nameEn: "Manager fixture",
  nameAr: null,
  role: "MANAGER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const subject = {
  id: "stats-subject",
  nameEn: "Subject fixture",
  nameAr: null,
};
const data: PersonalStatsData = {
  actorId: actor.id,
  subject,
  updatedAt: "2026-10-28T07:00:00.000Z",
  metrics: {
    today: "2026-10-28",
    doneThisWeek: 0,
    doneThisMonth: 0,
    onTime: { onTime: 0, completed: 0, rate: null },
    averageWorkingDays: null,
    rolloversThisMonth: 0,
    tasksRolledOverMoreThanOnce: 0,
    completedByWeek: [],
  },
};

function read({ userId = subject.id, header = actor.id, query = "" } = {}) {
  const request = new Request(
    `http://localhost:3000/api/stats/subject${query}`,
    {
      headers: {
        [personalStatsActorHeader]: header,
        "x-mahamm-test-now": data.updatedAt,
      },
    },
  );
  return GET(request, { params: Promise.resolve({ userId }) });
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("AUTH_TEST_MODE", "1");
  vi.stubEnv("DATABASE_URL", "postgresql://localhost/stats_route_test");
  mocks.actor.mockReset().mockResolvedValue(actor);
  mocks.stats.mockReset().mockResolvedValue(data);
  mocks.databaseAccess.mockReset();
});
afterEach(vi.unstubAllEnvs);

test("reads the subject with the authenticated actor and clock and prevents caching", async () => {
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(data);
  const call = mocks.stats.mock.calls[0];
  expect(call?.[1]).toEqual(actor);
  expect(call?.[2]).toBe(subject.id);
  expect(call?.[3].now().toISOString()).toBe(data.updatedAt);
});

test("rejects missing sessions, stale actor headers, and malformed input before accessing the database", async () => {
  mocks.actor.mockResolvedValueOnce(null);
  expect((await read()).status).toBe(401);
  expect((await read({ header: "previous-account" })).status).toBe(403);
  expect((await read({ userId: " " })).status).toBe(400);
  expect((await read({ userId: `${subject.id} ` })).status).toBe(400);
  expect((await read({ query: "?userId=another" })).status).toBe(400);
  expect(mocks.databaseAccess).not.toHaveBeenCalled();
  expect(mocks.stats).not.toHaveBeenCalled();
});

test("serializes service access decisions as uncached responses", async () => {
  mocks.stats.mockRejectedValueOnce(new TaskError("FORBIDDEN"));
  mocks.stats.mockRejectedValueOnce(new TaskError("NOT_FOUND"));
  for (const [status, code] of [
    [403, "FORBIDDEN"],
    [404, "NOT_FOUND"],
  ] as const) {
    const response = await read();
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: { code } });
  }
});
