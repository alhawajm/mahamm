import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "../../src/app/api/tasks/[taskId]/split/route";
import { myDayTaskSplitActorHeader } from "../../src/lib/task-split";
import { TaskError } from "../../src/server/services/task-transaction";

const mocks = vi.hoisted(() => ({
  getActor: vi.fn(),
  split: vi.fn(),
  database: {},
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.getActor }));
vi.mock("../../src/server/services/task-split", () => ({
  splitMyDayTask: mocks.split,
}));
vi.mock("../../src/server/db", () => ({ db: mocks.database }));

const actor = { id: "task-owner" };
const context = { params: Promise.resolve({ taskId: "overdue-task" }) };
const input = {
  title: "  Confirm one booking  ",
  dueDate: "2026-10-28",
  revision: "a".repeat(64),
  decisionId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
};
const origin = "http://localhost:3000";

function request(overrides: Record<string, string> = {}) {
  return new Request(`${origin}/api/tasks/overdue-task/split`, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      [myDayTaskSplitActorHeader]: actor.id,
      ...overrides,
    },
    body: JSON.stringify(input),
  });
}

beforeEach(() => {
  vi.stubEnv("AUTH_URL", origin);
  mocks.getActor.mockReset().mockResolvedValue(actor);
  mocks.split.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("rejects origin and account mismatches before attempting a split", async () => {
  expect(
    (await POST(request({ "sec-fetch-site": "cross-site" }), context)).status,
  ).toBe(403);
  expect(mocks.getActor).not.toHaveBeenCalled();
  expect(
    (
      await POST(
        request({ [myDayTaskSplitActorHeader]: "other-viewer" }),
        context,
      )
    ).status,
  ).toBe(403);
  expect(
    (await POST(request({ [myDayTaskSplitActorHeader]: "" }), context)).status,
  ).toBe(403);
  mocks.getActor.mockResolvedValue(null);
  expect((await POST(request(), context)).status).toBe(401);
  expect(mocks.split).not.toHaveBeenCalled();
});

test("passes a normalized draft and retains the service's conflict response", async () => {
  mocks.split.mockRejectedValue(new TaskError("CONFLICT"));
  const response = await POST(request(), context);
  expect(response.status).toBe(409);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    error: { code: "CONFLICT", messageKey: "TaskErrors.conflict" },
  });
  expect(mocks.split).toHaveBeenCalledExactlyOnceWith(
    mocks.database,
    actor,
    "overdue-task",
    {
      ...input,
      decisionId: input.decisionId.toLowerCase(),
      title: "Confirm one booking",
    },
    expect.objectContaining({ now: expect.any(Function) }),
  );
});
