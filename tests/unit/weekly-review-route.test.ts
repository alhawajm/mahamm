import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fixedClock } from "../../src/lib/clock";
import { taskSplitCapabilityHeader } from "../../src/lib/task-split";
import {
  weeklyReviewActorHeader,
  weeklyReviewModeHeader,
  type WeeklyReviewData,
} from "../../src/lib/weekly-review";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type { requestClock } from "../../src/server/request-clock";
import type { readWeeklyReview } from "../../src/server/services/weekly-review";
import type { submitWeeklyReviewMutation } from "../../src/server/services/weekly-review-decision";
import { TaskError } from "../../src/server/services/task-transaction";

const dependencies = vi.hoisted(() => ({
  actor: vi.fn<() => Promise<SessionIdentity | null>>(),
  read: vi.fn<typeof readWeeklyReview>(),
  write: vi.fn<typeof submitWeeklyReviewMutation>(),
  clock: vi.fn<typeof requestClock>(),
  databaseAccess: vi.fn(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: dependencies.actor }));
vi.mock("../../src/server/services/weekly-review", () => ({
  readWeeklyReview: dependencies.read,
}));
vi.mock("../../src/server/services/weekly-review-decision", () => ({
  submitWeeklyReviewMutation: dependencies.write,
}));
vi.mock("../../src/server/request-clock", () => ({
  requestClock: dependencies.clock,
}));
vi.mock("../../src/server/db", () => ({
  get db() {
    dependencies.databaseAccess();
    return {};
  },
}));

import { GET, POST, runtime } from "../../src/app/api/review/route";

const actor: SessionIdentity = {
  id: "review-actor",
  email: "fixture@example.invalid",
  nameEn: "Ali",
  nameAr: "علي",
  role: "MEMBER",
  active: true,
  locale: "en",
  theme: "SYSTEM",
};
const owner = {
  id: "task-owner",
  nameEn: "Fixture owner",
  nameAr: null,
  active: true,
};
const dto: WeeklyReviewData = {
  actorId: actor.id,
  presenting: false,
  updatedAt: "2026-10-28T07:00:00.000Z",
  period: {
    today: "2026-10-28",
    weekStart: "2026-10-25",
    weekEnd: "2026-10-29",
    previousWeekStart: "2026-10-18",
    upcomingEventThrough: "2026-11-27",
    highlighted: false,
  },
  review: {
    id: "weekly-record",
    startedAt: "2026-10-25T06:00:00.000Z",
    completedAt: null,
  },
  completed: [
    {
      id: "completed-task",
      title: "Completed fixture work",
      owner,
      project: null,
      completedAt: "2026-10-21T07:00:00.000Z",
    },
  ],
  blocked: [
    {
      id: "blocked-task",
      title: "Blocked fixture work",
      owner,
      project: { id: "project", name: "Fixture project" },
      blockedReason: null,
      blockedSince: null,
      revision: "a".repeat(64),
      canAddHelper: false,
      helperIds: [],
    },
  ],
  decisions: [
    {
      id: "decision-task",
      title: "Overdue fixture work",
      owner,
      project: null,
      dueDate: "2026-10-26",
      rolloverCount: 0,
      revision: "b".repeat(64),
      actions: [],
    },
  ],
  events: [
    {
      id: "event-project",
      name: "Fixture event",
      date: "2026-11-27",
      progress: { done: 1, inProgress: 1, inReview: 0, total: 2 },
    },
  ],
  dueThisWeek: [
    { id: "due-task", title: "Due fixture work", owner, dueDate: "2026-10-29" },
  ],
  people: [owner],
  holidays: [],
  load: { total: 1, people: [] },
  canFinish: false,
};
const clock = fixedClock(new Date(dto.updatedAt));

function request(
  query = "",
  expectedActor: string | null = actor.id,
  mode?: string,
) {
  const headers = new Headers();
  if (expectedActor !== null)
    headers.set(weeklyReviewActorHeader, expectedActor);
  if (mode !== undefined) headers.set(weeklyReviewModeHeader, mode);
  return new Request(`https://mahamm.example.invalid/api/review${query}`, {
    headers,
  });
}

async function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  const body: unknown = await response.json();
  expect(body).toEqual({
    error: { code, messageKey: expect.stringMatching(/^TaskErrors\./u) },
  });
  return body;
}

beforeEach(() => {
  vi.resetAllMocks();
  dependencies.actor.mockResolvedValue(actor);
  dependencies.read.mockResolvedValue(dto);
  dependencies.clock.mockReturnValue(clock);
});
afterEach(() => vi.unstubAllEnvs());

test("only sends Split to clients that can display the decision", async () => {
  dependencies.read.mockResolvedValue({
    ...dto,
    decisions: dto.decisions.map((task) => ({
      ...task,
      actions: ["NEW_DATE", "SPLIT"],
    })),
  });
  const legacy = await GET(request());
  const compatible = request();
  compatible.headers.set(taskSplitCapabilityHeader, "1");
  const updated = await GET(compatible);
  expect(legacy.status).toBe(200);
  expect(updated.status).toBe(200);
  expect(await legacy.json()).toMatchObject({
    decisions: [{ actions: ["NEW_DATE"] }],
  });
  expect(await updated.json()).toMatchObject({
    decisions: [{ actions: ["NEW_DATE", "SPLIT"] }],
  });
});

const origin = "https://mahamm.example.invalid";
const finish = { action: "FINISH", weekStart: "2026-10-25" };

function mutation(body: unknown, headers?: HeadersInit) {
  vi.stubEnv("AUTH_URL", origin);
  const requestHeaders = new Headers({
    origin,
    "Content-Type": "application/json",
    [weeklyReviewActorHeader]: actor.id,
    [weeklyReviewModeHeader]: "presentation",
  });
  new Headers(headers).forEach((value, name) =>
    requestHeaders.set(name, value),
  );
  return new Request(`${origin}/api/review`, {
    method: "POST",
    headers: requestHeaders,
    body: JSON.stringify(body),
  });
}

test("POST uses the active request identity and clock without returning task data", async () => {
  const incoming = mutation(finish);
  const response = await POST(incoming);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ ok: true });
  expect(dependencies.clock).toHaveBeenCalledExactlyOnceWith(incoming.headers);
  expect(dependencies.write).toHaveBeenCalledExactlyOnceWith(
    {},
    actor,
    finish,
    clock,
  );
});

test("POST rejects a different site or account before accessing task data", async () => {
  await failure(
    await POST(mutation(finish, { origin: "https://other.example.invalid" })),
    403,
    "FORBIDDEN",
  );
  await failure(
    await POST(
      mutation(finish, { [weeklyReviewActorHeader]: "other-account" }),
    ),
    403,
    "FORBIDDEN",
  );
  expect(dependencies.write).not.toHaveBeenCalled();
  expect(dependencies.databaseAccess).not.toHaveBeenCalled();
});

test("POST rejects payloads with unrecognized fields before database access", async () => {
  await failure(
    await POST(mutation({ ...finish, role: "ADMIN" })),
    400,
    "INVALID_INPUT",
  );
  expect(dependencies.write).not.toHaveBeenCalled();
  expect(dependencies.databaseAccess).not.toHaveBeenCalled();
});

test.each(["MEMBER", "MANAGER", "EXECUTIVE", "ADMIN"] as const)(
  "returns the same strict current-week read contract for %s with the request clock",
  async (role) => {
    const current = { ...actor, role };
    dependencies.actor.mockResolvedValue(current);
    const incoming = request();
    const response = await GET(incoming);
    expect(runtime).toBe("nodejs");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(await response.json()).toEqual(dto);
    expect(dependencies.clock).toHaveBeenCalledExactlyOnceWith(
      incoming.headers,
    );
    expect(dependencies.read).toHaveBeenCalledExactlyOnceWith(
      {},
      current,
      clock,
      false,
    );
    expect(dependencies.databaseAccess).toHaveBeenCalledOnce();
  },
);

test("explicit presentation mode requests only the shared projection", async () => {
  const presented = { ...dto, presenting: true };
  dependencies.read.mockResolvedValue(presented);
  const response = await GET(request("", actor.id, "presentation"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(presented);
  expect(dependencies.read).toHaveBeenCalledExactlyOnceWith(
    {},
    actor,
    clock,
    true,
  );
});

test("explicit workspace mode can return the authorized named projection", async () => {
  const workspace = {
    ...dto,
    load: { total: 1, people: [{ person: owner, count: 1 }] },
  };
  dependencies.read.mockResolvedValue(workspace);
  const response = await GET(request("", actor.id, "workspace"));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(workspace);
  expect(dependencies.read).toHaveBeenCalledExactlyOnceWith(
    {},
    actor,
    clock,
    false,
  );
});

test.each(["", "PRESENTATION", "presentation, workspace"])(
  "rejects unknown mode %j before database access",
  async (mode) => {
    await failure(await GET(request("", actor.id, mode)), 400, "INVALID_INPUT");
    expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    expect(dependencies.read).not.toHaveBeenCalled();
  },
);

test.each([true, false])(
  "refuses presentation responses containing named workload data (declared presentation %s)",
  async (presenting) => {
    dependencies.read.mockResolvedValue({
      ...dto,
      presenting,
      load: { total: 1, people: [{ person: owner, count: 1 }] },
    });
    const body = await failure(
      await GET(request("", actor.id, "presentation")),
      503,
      "UNAVAILABLE",
    );
    expect(JSON.stringify(body)).not.toContain(owner.nameEn);
  },
);

test("refuses a projection bound to a different account", async () => {
  dependencies.read.mockResolvedValue({ ...dto, actorId: "another-account" });
  await failure(await GET(request()), 503, "UNAVAILABLE");
});

test("preserves absent review and nullable legacy task fields without fabricating values", async () => {
  const nullable: WeeklyReviewData = {
    ...dto,
    review: null,
    completed: [{ ...dto.completed[0], completedAt: null }],
    blocked: [{ ...dto.blocked[0], project: null }],
    events: [],
    dueThisWeek: [],
  };
  dependencies.read.mockResolvedValue(nullable);
  expect(await (await GET(request())).json()).toEqual(nullable);
});

test("anonymous access fails before inspecting selectors or importing the database", async () => {
  dependencies.actor.mockResolvedValue(null);
  await failure(
    await GET(request("?actorId=other", null)),
    401,
    "UNAUTHENTICATED",
  );
  expect(dependencies.databaseAccess).not.toHaveBeenCalled();
  expect(dependencies.read).not.toHaveBeenCalled();
  expect(dependencies.clock).not.toHaveBeenCalled();
});

test.each([null, "", "other-account", actor.id.toUpperCase()])(
  "rejects missing or nonexact expected actor %s before database access",
  async (expectedActor) => {
    await failure(await GET(request("", expectedActor)), 403, "FORBIDDEN");
    expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    expect(dependencies.read).not.toHaveBeenCalled();
    expect(dependencies.clock).not.toHaveBeenCalled();
  },
);

test.each([
  "?weekStart=2026-10-18",
  "?actorId=other",
  "?role=ADMIN",
  "?unused",
])(
  "rejects query selectors %s rather than exposing historical or alternate views",
  async (query) => {
    await failure(await GET(request(query)), 400, "INVALID_INPUT");
    expect(dependencies.databaseAccess).not.toHaveBeenCalled();
    expect(dependencies.read).not.toHaveBeenCalled();
    expect(dependencies.clock).not.toHaveBeenCalled();
  },
);

test.each([
  ["UNAUTHENTICATED", 401],
  ["FORBIDDEN", 403],
  ["CONFLICT", 409],
  ["UNAVAILABLE", 503],
] as const)("maps service %s to uncached HTTP %s", async (code, status) => {
  dependencies.read.mockRejectedValue(new TaskError(code));
  await failure(await GET(request()), status, code);
});

test.each([
  { privateTasks: ["Private fixture sentinel"] },
  { updatedAt: "not-an-instant" },
  { period: { ...dto.period, today: "2026-02-30" } },
  { period: { ...dto.period, internalRole: "ADMIN" } },
  { review: { ...dto.review, facilitatorEmail: "internal@example.invalid" } },
  {
    completed: [
      { ...dto.completed[0], description: "Private fixture sentinel" },
    ],
  },
  {
    completed: [
      { ...dto.completed[0], owner: { ...owner, email: actor.email } },
    ],
  },
  {
    blocked: [
      {
        ...dto.blocked[0],
        project: { id: "project", name: "Fixture", searchText: "internal" },
      },
    ],
  },
  {
    events: [
      { ...dto.events[0], progress: { ...dto.events[0].progress, total: -1 } },
    ],
  },
  { events: [{ ...dto.events[0], ownerEmail: actor.email }] },
  {
    events: [
      { ...dto.events[0], progress: { ...dto.events[0].progress, count: 10 } },
    ],
  },
  { dueThisWeek: [{ ...dto.dueThisWeek[0], dueDate: null }] },
  {
    dueThisWeek: [
      { ...dto.dueThisWeek[0], description: "Private fixture sentinel" },
    ],
  },
])(
  "refuses malformed or excessive response data %# without serializing it",
  async (patch) => {
    dependencies.read.mockResolvedValue({
      ...dto,
      ...patch,
    } as WeeklyReviewData);
    const body = await failure(await GET(request()), 503, "UNAVAILABLE");
    expect(JSON.stringify(body)).not.toMatch(
      /Private fixture sentinel|internal|example\.invalid/u,
    );
  },
);

test("unexpected service errors do not serialize or log their private diagnostics", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    dependencies.read.mockRejectedValue(new Error("Private fixture sentinel"));
    const body = await failure(await GET(request()), 503, "UNAVAILABLE");
    expect(JSON.stringify(body)).not.toContain("Private fixture sentinel");
    expect(error).not.toHaveBeenCalled();
  } finally {
    error.mockRestore();
  }
});
