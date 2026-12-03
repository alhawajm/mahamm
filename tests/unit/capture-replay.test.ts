import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "../../src/app/api/tasks/route";
import type { Task } from "../../src/generated/prisma/client";
import {
  captureReplayHeaders,
  captureReplaySchema,
} from "../../src/lib/capture-replay";
import { taskDto } from "../../src/lib/tasks";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type { createTask } from "../../src/server/services/tasks";

const dependencies = vi.hoisted(() => ({
  actor: vi.fn<() => Promise<SessionIdentity | null>>(),
  create: vi.fn<typeof createTask>(),
  database: vi.fn(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: dependencies.actor }));
vi.mock("../../src/server/db", () => ({
  get db() {
    dependencies.database();
    return {};
  },
}));
vi.mock("../../src/server/services/tasks", async (original) => ({
  ...(await original<typeof import("../../src/server/services/tasks")>()),
  createTask: dependencies.create,
}));
const actor: SessionIdentity = {
  id: "capture-replay-actor",
  email: "fixture@example.invalid",
  nameEn: "Fixture",
  nameAr: null,
  active: true,
  role: "MEMBER",
  locale: "en",
  theme: "SYSTEM",
};
const at = new Date("2026-10-28T07:00:00.000Z");
const task: Task = {
  id: "capture-replay-task",
  title: "Fixture",
  description: null,
  searchText: "fixture",
  projectId: null,
  ownerId: actor.id,
  creatorId: actor.id,
  requesterId: actor.id,
  reviewerId: null,
  status: "TODO",
  acceptance: "ACCEPTED",
  declineReason: null,
  declineNote: null,
  priority: "NORMAL",
  dueDate: at,
  dueTime: null,
  plannedDate: null,
  isPrivate: true,
  isBlocked: false,
  blockedReason: null,
  blockedSince: null,
  rolloverCount: 0,
  lastActivityAt: at,
  startedAt: null,
  completedAt: null,
  droppedAt: null,
  dropReason: null,
  duplicateOfId: null,
  templateItemId: null,
  eventRequestBatchId: null,
  recurrenceId: null,
  sortKey: null,
  createdAt: at,
  updatedAt: at,
};
const replay = {
  actorId: actor.id,
  id: "6acaad73-10a0-4838-9b55-7d47d415f2fa",
  capturedAt: "2026-10-26T07:00:00.000Z",
};
const headers = {
  [captureReplayHeaders.actor]: replay.actorId,
  [captureReplayHeaders.id]: replay.id,
  [captureReplayHeaders.capturedAt]: replay.capturedAt,
};
function request(extra: Record<string, string> = {}) {
  return new Request("https://mahamm.example.invalid/api/tasks", {
    method: "POST",
    headers: {
      origin: "https://mahamm.example.invalid",
      "content-type": "application/json",
      ...extra,
    },
    body: JSON.stringify({ title: "Fixture" }),
  });
}
beforeEach(() => {
  vi.stubEnv("AUTH_URL", "https://mahamm.example.invalid");
  dependencies.actor.mockResolvedValue(actor);
  dependencies.create.mockResolvedValue(task);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

test("valid capture metadata keeps the body, TaskDto and legacy callers compatible", async () => {
  const response = await POST(request(headers));
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(taskDto(task));
  expect(dependencies.create).toHaveBeenLastCalledWith(
    {},
    actor,
    expect.objectContaining({ title: "Fixture" }),
    expect.any(Object),
    replay,
  );
  await POST(request());
  expect(dependencies.create.mock.calls.at(-1)).toHaveLength(4);
});

test.each(Object.keys(headers))(
  "missing replay header %s is rejected before authentication or database access",
  async (name) => {
    const partial: Record<string, string> = { ...headers };
    delete partial[name];
    const response = await POST(request(partial));
    expect(response.status).toBe(400);
    expect(dependencies.actor).not.toHaveBeenCalled();
    expect(dependencies.database).not.toHaveBeenCalled();
    expect(dependencies.create).not.toHaveBeenCalled();
  },
);

test.each([
  { [captureReplayHeaders.actor]: "" },
  { [captureReplayHeaders.id]: "not-a-uuid" },
  { [captureReplayHeaders.capturedAt]: "yesterday" },
  { [captureReplayHeaders.capturedAt]: "2026-02-30T07:00:00Z" },
])(
  "invalid replay metadata is rejected before any database access: %j",
  async (invalid) => {
    expect((await POST(request({ ...headers, ...invalid }))).status).toBe(400);
    expect(dependencies.database).not.toHaveBeenCalled();
  },
);

test("an authenticated account mismatch is forbidden without forwarding the capture", async () => {
  const response = await POST(
    request({ ...headers, [captureReplayHeaders.actor]: "another-fixture" }),
  );
  expect(response.status).toBe(403);
  expect(dependencies.database).not.toHaveBeenCalled();
  expect(dependencies.create).not.toHaveBeenCalled();
});

test("a valid replay still requires current authentication", async () => {
  dependencies.actor.mockResolvedValue(null);
  expect((await POST(request(headers))).status).toBe(401);
  expect(dependencies.database).not.toHaveBeenCalled();
});

test.each([
  { id: `${replay.id}\n` },
  { capturedAt: "0000-01-01T00:00:00Z" },
  { capturedAt: "0001-01-01T00:00:00+14:00" },
  { capturedAt: "9999-12-31T23:59:59-14:00" },
  { capturedAt: `${replay.capturedAt}\n` },
  { extra: true },
])(
  "the shared contract rejects unsupported timestamp/identity metadata: %j",
  async (invalid) => {
    expect(
      captureReplaySchema.safeParse({ ...replay, ...invalid }).success,
    ).toBe(false);
  },
);

test("the shared contract permits explicit ISO offsets and normalizes UUID case", () => {
  expect(
    captureReplaySchema.parse({
      ...replay,
      id: replay.id.toUpperCase(),
      capturedAt: "2026-10-26T10:00:00+03:00",
    }),
  ).toEqual({ ...replay, capturedAt: "2026-10-26T10:00:00+03:00" });
});
