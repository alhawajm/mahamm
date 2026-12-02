import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { POST as checklistPost } from "../../src/app/api/tasks/[taskId]/checklist/route";
import { POST as commentPost } from "../../src/app/api/tasks/[taskId]/comments/route";
import { GET as detailGet } from "../../src/app/api/tasks/[taskId]/detail/route";
import { systemClock } from "../../src/lib/clock";
import {
  taskChecklistActionSchema,
  taskCommentInputSchema,
  taskDetailEventSchema,
} from "../../src/lib/task-detail";
import { taskBlockInputSchema } from "../../src/lib/task-lifecycle";
import { taskSplitCapabilityHeader } from "../../src/lib/task-split";
import type { SessionIdentity } from "../../src/server/auth/identity";
import type {
  addTaskComment,
  changeChecklist,
  getTaskDetail,
} from "../../src/server/services/task-detail";
import { TaskError } from "../../src/server/services/task-transaction";

const mocks = vi.hoisted(() => ({
  actor: vi.fn<() => Promise<SessionIdentity | null>>(),
  detail: vi.fn<typeof getTaskDetail>(),
  checklist: vi.fn<typeof changeChecklist>(),
  comment: vi.fn<typeof addTaskComment>(),
}));
vi.mock("../../src/server/auth/auth", () => ({ getActor: mocks.actor }));
vi.mock("../../src/server/db", () => ({ db: {} }));
vi.mock("../../src/server/services/task-detail", () => ({
  getTaskDetail: mocks.detail,
  changeChecklist: mocks.checklist,
  addTaskComment: mocks.comment,
}));

const now = "2026-10-28T07:00:00.000Z";
const person = { id: "person", nameEn: "Ali", nameAr: "علي", active: true };
const actor: SessionIdentity = {
  ...person,
  email: "user@example.invalid",
  locale: "en",
  theme: "SYSTEM",
  role: "MEMBER",
};
const taskId = "task";
const context = { params: Promise.resolve({ taskId }) };

test("strict commands preserve Markdown and normalize only checklist text", () => {
  expect(
    taskChecklistActionSchema.parse({ action: "ADD", text: "  Do this  " }),
  ).toEqual({ action: "ADD", text: "Do this" });
  expect(
    taskCommentInputSchema.parse({
      body: "  **Keep markdown**  ",
      mentionIds: ["user"],
    }),
  ).toEqual({ body: "  **Keep markdown**  ", mentionIds: ["user"] });
  expect(
    taskBlockInputSchema.parse({
      action: "BLOCK",
      reason: "  Waiting  ",
      mentionIds: ["user"],
    }),
  ).toEqual({ action: "BLOCK", reason: "Waiting", mentionIds: ["user"] });
  expect(
    taskBlockInputSchema.safeParse({ action: "UNBLOCK", mentionIds: ["user"] })
      .success,
  ).toBe(false);
  for (const value of [
    { action: "REORDER", itemIds: ["same", "same"] },
    { action: "TOGGLE", itemId: "item", done: "true" },
    { action: "ADD", text: " " },
  ])
    expect(taskChecklistActionSchema.safeParse(value).success).toBe(false);
  for (const value of [
    { body: " " },
    { body: "Null\u0000byte" },
    { body: "Text", actorId: "other" },
    { body: "Text", mentionIds: [""] },
  ])
    expect(taskCommentInputSchema.safeParse(value).success).toBe(false);
});

test("activity DTO rejects raw fields and unrecognized events", () => {
  const safe = {
    kind: "event",
    id: "event",
    actor: person,
    type: "STATUS_CHANGED",
    status: "DONE",
    createdAt: now,
  };
  expect(taskDetailEventSchema.safeParse(safe).success).toBe(true);
  expect(
    taskDetailEventSchema.safeParse({ ...safe, data: { reason: "internal" } })
      .success,
  ).toBe(false);
  expect(
    taskDetailEventSchema.safeParse({ ...safe, type: "COMMENTED" }).success,
  ).toBe(false);
});

describe("Task detail HTTP adapters", () => {
  const origin = "http://localhost";
  const get = (suffix = "") =>
    new Request(`${origin}/api/tasks/${taskId}/detail${suffix}`);
  const post = (part: string, input: unknown, requestOrigin = origin) =>
    new Request(`${origin}/api/tasks/${taskId}/${part}`, {
      method: "POST",
      headers: { origin: requestOrigin, "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  beforeEach(() => {
    vi.stubEnv("AUTH_URL", origin);
    mocks.actor.mockReset().mockResolvedValue(actor);
    mocks.detail.mockReset();
    mocks.checklist.mockReset();
    mocks.comment.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  test("returns opaque no-store detail errors and rejects override parameters", async () => {
    const override = await detailGet(get("?userId=other"), context);
    expect(override.status).toBe(400);
    expect(mocks.detail).not.toHaveBeenCalled();
    mocks.detail.mockRejectedValueOnce(new TaskError("NOT_FOUND"));
    const hidden = await detailGet(get(), context);
    expect(hidden.status).toBe(404);
    expect(hidden.headers.get("cache-control")).toBe("no-store");
    expect(await hidden.json()).toEqual({
      error: { code: "NOT_FOUND", messageKey: "TaskErrors.notFound" },
    });
    expect(mocks.detail).toHaveBeenCalledWith(
      {},
      actor,
      taskId,
      systemClock,
      false,
    );
    const updated = get();
    updated.headers.set(taskSplitCapabilityHeader, "1");
    mocks.detail.mockRejectedValueOnce(new TaskError("NOT_FOUND"));
    expect((await detailGet(updated, context)).status).toBe(404);
    expect(mocks.detail).toHaveBeenLastCalledWith(
      {},
      actor,
      taskId,
      systemClock,
      true,
    );
  });

  test("checklist/comment require valid same-origin strict commands and a signed-in actor", async () => {
    expect(
      (
        await checklistPost(
          post(
            "checklist",
            { action: "ADD", text: "Valid" },
            "https://example.invalid",
          ),
          context,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await commentPost(
          post("comments", { body: "Valid", authorId: "spoof" }),
          context,
        )
      ).status,
    ).toBe(400);
    mocks.actor.mockResolvedValue(null);
    expect(
      (await commentPost(post("comments", { body: "Valid" }), context)).status,
    ).toBe(401);
    expect(mocks.checklist).not.toHaveBeenCalled();
    expect(mocks.comment).not.toHaveBeenCalled();
  });

  test("returns the bounded committed payload and uses existing task response conventions", async () => {
    mocks.checklist.mockResolvedValue({
      checklist: [{ id: "new", text: "Item", done: false }],
      lastActivityAt: now,
    });
    const checklist = await checklistPost(
      post("checklist", { action: "ADD", text: "  Item  " }),
      context,
    );
    expect(checklist.status).toBe(200);
    expect(checklist.headers.get("cache-control")).toBe("no-store");
    expect(mocks.checklist).toHaveBeenCalledWith(
      {},
      actor,
      taskId,
      { action: "ADD", text: "Item" },
      systemClock,
    );
    mocks.comment.mockResolvedValue({
      comment: {
        kind: "comment",
        id: "new",
        author: person,
        body: "Comment",
        createdAt: now,
      },
      lastActivityAt: now,
    });
    const comment = await commentPost(
      post("comments", { body: "Comment", mentionIds: ["user"] }),
      context,
    );
    expect(comment.status).toBe(201);
    expect(comment.headers.get("cache-control")).toBe("no-store");
    expect(mocks.comment).toHaveBeenCalledWith(
      {},
      actor,
      taskId,
      { body: "Comment", mentionIds: ["user"] },
      systemClock,
    );
  });
});
