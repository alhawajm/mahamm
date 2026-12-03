import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "../../src/app/api/overview/attention/route";
import type { Task } from "../../src/generated/prisma/client";
import { overviewAttentionActorHeader } from "../../src/lib/overview-attention";
import { taskDto } from "../../src/lib/tasks";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type { submitOverviewAttentionDecision } from "../../src/server/services/overview-attention";

const mocks = vi.hoisted(() => ({
  actor: vi.fn<() => Promise<SessionIdentity | null>>(),
  submit: vi.fn<typeof submitOverviewAttentionDecision>(),
  databaseAccess: vi.fn(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.actor }));
vi.mock("../../src/server/services/overview-attention", () => ({
  submitOverviewAttentionDecision: mocks.submit,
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
const date = new Date("2026-10-28T07:00:00Z");
const task: Task = {
  id: "overview-task",
  title: "Review workshop logistics",
  description: null,
  searchText: "internal",
  projectId: null,
  ownerId: "task-owner",
  creatorId: "task-owner",
  requesterId: "task-owner",
  reviewerId: null,
  status: "DROPPED",
  acceptance: "ACCEPTED",
  declineReason: null,
  declineNote: null,
  priority: "NORMAL",
  dueDate: new Date("2026-10-15T00:00:00Z"),
  dueTime: null,
  plannedDate: null,
  isPrivate: false,
  isBlocked: false,
  blockedReason: null,
  blockedSince: null,
  rolloverCount: 0,
  lastActivityAt: date,
  startedAt: null,
  completedAt: null,
  droppedAt: date,
  dropReason: "Replaced by another task.",
  duplicateOfId: null,
  templateItemId: null,
  eventRequestBatchId: null,
  recurrenceId: null,
  sortKey: null,
  createdAt: date,
  updatedAt: date,
};
const decision = {
  taskId: task.id,
  revision: "a".repeat(64),
  decisionId: "6184DF32-313A-4ADC-BE82-710578469B6D",
  action: "DROP",
  reason: "  Replaced by another task.  ",
};

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/overview/attention", {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
      [overviewAttentionActorHeader]: actor.id,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv("AUTH_URL", "http://localhost:3000");
  mocks.actor.mockReset().mockResolvedValue(actor);
  mocks.submit.mockReset().mockResolvedValue(task);
  mocks.databaseAccess.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("returns the uncached ordinary task DTO for the authenticated actor's decision", async () => {
  const response = await POST(request(decision));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual(taskDto(task));
  expect(mocks.submit).toHaveBeenCalledWith(
    {},
    actor,
    {
      ...decision,
      decisionId: decision.decisionId.toLowerCase(),
      reason: task.dropReason,
    },
    expect.objectContaining({ now: expect.any(Function) }),
  );
});

test("denies cross-origin or stale-account writes before database access", async () => {
  expect(
    (await POST(request(decision, { origin: "https://example.invalid" })))
      .status,
  ).toBe(403);
  expect(mocks.actor).not.toHaveBeenCalled();
  expect(
    (
      await POST(
        request(decision, {
          [overviewAttentionActorHeader]: "previous-account",
        }),
      )
    ).status,
  ).toBe(403);
  mocks.actor.mockResolvedValueOnce(null);
  expect((await POST(request(decision))).status).toBe(401);
  expect(mocks.databaseAccess).not.toHaveBeenCalled();
  expect(mocks.submit).not.toHaveBeenCalled();
});

test("rejects invalid decisions and caller-controlled extra fields", async () => {
  for (const body of [
    { ...decision, revision: "invalid" },
    { ...decision, decisionId: "invalid" },
    { ...decision, reason: "   " },
    { ...decision, ownerId: "another-user" },
    { ...decision, actorId: "another-user" },
  ]) {
    expect((await POST(request(body))).status).toBe(400);
  }
  expect(mocks.databaseAccess).not.toHaveBeenCalled();
  expect(mocks.submit).not.toHaveBeenCalled();
});
