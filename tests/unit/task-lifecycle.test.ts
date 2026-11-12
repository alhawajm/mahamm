import { describe, expect, test } from "vitest";
import {
  LifecycleError,
  planBlockChange,
  planStatusChange,
  taskBlockInputSchema,
  taskStatusInputSchema,
  type LifecycleTask,
  type TaskStatusInput,
} from "../../src/lib/task-lifecycle";
import { calendarDateToStorage } from "../../src/lib/time";

const now = new Date("2026-10-28T07:00:00.000Z");
const earlier = new Date("2026-10-28T06:00:00.000Z");
const due = calendarDateToStorage("2026-10-29");
function task(patch: Partial<LifecycleTask> = {}): LifecycleTask {
  return {
    status: "TODO",
    acceptance: "ACCEPTED",
    ownerId: "owner",
    reviewerId: null,
    dueDate: due,
    dueTime: "16:30",
    startedAt: null,
    completedAt: null,
    droppedAt: null,
    dropReason: null,
    isBlocked: false,
    blockedReason: null,
    blockedSince: null,
    plannedDate: null,
    ...patch,
  };
}
function fails(work: () => unknown, code: LifecycleError["code"]) {
  try {
    work();
    throw new Error("Expected a lifecycle failure.");
  } catch (error) {
    expect(error).toBeInstanceOf(LifecycleError);
    expect(error).toMatchObject({ code });
  }
}
const commands: TaskStatusInput[] = [
  { action: "START", startAnyway: false },
  { action: "PAUSE" },
  { action: "COMPLETE" },
  { action: "SEND_FOR_REVIEW", reviewerId: "reviewer" },
  { action: "APPROVE" },
  { action: "RETURN", comment: "**Please revise**" },
  { action: "DROP", reason: "No longer required" },
  { action: "REOPEN" },
];
type State = LifecycleTask["status"];
const states: State[] = ["TODO", "IN_PROGRESS", "IN_REVIEW", "DONE", "DROPPED"];
const acceptances: LifecycleTask["acceptance"][] = [
  "ACCEPTED",
  "PENDING",
  "DECLINED",
];
const allowed: Record<
  TaskStatusInput["action"],
  Partial<Record<State, State>>
> = {
  START: { TODO: "IN_PROGRESS" },
  PAUSE: { IN_PROGRESS: "TODO" },
  COMPLETE: { TODO: "DONE", IN_PROGRESS: "DONE" },
  SEND_FOR_REVIEW: { IN_PROGRESS: "IN_REVIEW" },
  APPROVE: { IN_REVIEW: "DONE" },
  RETURN: { IN_REVIEW: "IN_PROGRESS" },
  DROP: { TODO: "DROPPED", IN_PROGRESS: "DROPPED", IN_REVIEW: "DROPPED" },
  REOPEN: { DONE: "TODO", DROPPED: "TODO" },
};

describe("lifecycle input boundaries", () => {
  test.each(commands)("accepts $action and supplies safe defaults", (input) => {
    expect(taskStatusInputSchema.parse(input)).toEqual(input);
  });
  test("START defaults without smuggling WIP policy into the pure plan", () => {
    expect(taskStatusInputSchema.parse({ action: "START" })).toEqual({
      action: "START",
      startAnyway: false,
    });
    expect(
      planStatusChange(task(), { action: "START", startAnyway: true }, now),
    ).toEqual(
      planStatusChange(task(), { action: "START", startAnyway: false }, now),
    );
  });
  test("keeps Markdown comments and trims stored/audited reasons", () => {
    const comment = "  **Please revise**\n\n- Detail  ";
    expect(taskStatusInputSchema.parse({ action: "RETURN", comment })).toEqual({
      action: "RETURN",
      comment,
    });
    expect(
      taskStatusInputSchema.parse({
        action: "DROP",
        reason: "  Changed scope  ",
      }),
    ).toEqual({ action: "DROP", reason: "Changed scope" });
    expect(
      taskBlockInputSchema.parse({
        action: "BLOCK",
        reason: "  Waiting for review  ",
      }),
    ).toEqual({ action: "BLOCK", reason: "Waiting for review" });
  });
  test.each([
    {},
    { action: "UNKNOWN" },
    { action: "START", startAnyway: "true" },
    { action: "START", actorId: "other" },
    { action: "PAUSE", reviewerId: "other" },
    { action: "COMPLETE", status: "DONE" },
    { action: "APPROVE", reason: "skip" },
    { action: "SEND_FOR_REVIEW", reviewerId: " " },
    { action: "SEND_FOR_REVIEW", reviewerId: null },
    { action: "SEND_FOR_REVIEW", reviewerId: "bad\u0000id" },
    { action: "RETURN" },
    { action: "RETURN", comment: "\n " },
    { action: "RETURN", comment: "bad\u0000text" },
    { action: "DROP" },
    { action: "DROP", reason: " " },
    { action: "DROP", reason: "bad\u0000text" },
    { action: "REOPEN", dueDate: "2026-10-29" },
  ])("rejects unsupported status input %#", (input) => {
    expect(taskStatusInputSchema.safeParse(input).success).toBe(false);
  });
  test.each([
    {},
    { action: "BLOCK" },
    { action: "BLOCK", reason: "\n " },
    { action: "BLOCK", reason: "bad\u0000text" },
    { action: "BLOCK", reason: "Waiting", isBlocked: true },
    { action: "UNBLOCK", reason: "ignored" },
    { action: "UNBLOCK", actorId: "other" },
  ])("rejects unsupported block input %#", (input) => {
    expect(taskBlockInputSchema.safeParse(input).success).toBe(false);
  });
});

describe("status and acceptance contract", () => {
  const cases = commands.flatMap((command) =>
    states.flatMap((status) =>
      acceptances.map((acceptance) => ({
        action: command.action,
        command,
        status,
        acceptance,
        expected:
          acceptance === "ACCEPTED" || command.action === "DROP"
            ? allowed[command.action][status]
            : undefined,
      })),
    ),
  );
  test.each(cases)(
    "$action from $status/$acceptance",
    ({ command, status, acceptance, expected }) => {
      const value = task({ status, acceptance });
      if (!expected) {
        fails(
          () => planStatusChange(value, command, now, "reviewer"),
          "CONFLICT",
        );
        return;
      }
      const result = planStatusChange(value, command, now, "reviewer");
      expect(result.data.status).toBe(expected);
      expect(result.data).not.toHaveProperty("acceptance");
      expect(result.events[0].data).toMatchObject({
        from: status,
        to: expected,
        action: command.action,
      });
    },
  );
  test.each(["PENDING", "DECLINED"] as const)(
    "cancellation preserves unaccepted %s with no suggested date",
    (acceptance) => {
      const result = planStatusChange(
        task({ acceptance, dueDate: null }),
        { action: "DROP", reason: "  Cancel this request  " },
        now,
      );
      expect(result.data).toMatchObject({
        status: "DROPPED",
        dropReason: "Cancel this request",
        droppedAt: now,
        completedAt: null,
      });
      expect(result.data).not.toHaveProperty("acceptance");
      expect(result.events[0]).toEqual({
        type: "DROPPED",
        data: {
          from: "TODO",
          to: "DROPPED",
          action: "DROP",
          reason: "Cancel this request",
        },
      });
    },
  );
  test.each(commands)("accepted $action requires a due date", (input) => {
    fails(
      () => planStatusChange(task({ dueDate: null }), input, now, "reviewer"),
      "INVALID_INPUT",
    );
  });
  test.each([
    { dueDate: new Date("invalid") },
    { dueTime: "24:00" },
    { dueDate: new Date("0000-01-01T00:00:00Z") },
  ])("rejects invalid accepted deadline %#", (patch) => {
    fails(
      () =>
        planStatusChange(
          task(patch),
          { action: "START", startAnyway: false },
          now,
        ),
      "INVALID_INPUT",
    );
  });
  test("defensively rejects a malformed command at the plan boundary", () => {
    fails(
      () => planStatusChange(task(), { action: "DROP", reason: " " }, now),
      "INVALID_INPUT",
    );
    fails(
      () => planBlockChange(task(), { action: "BLOCK", reason: " " }, now),
      "INVALID_INPUT",
    );
  });
  test.each([new Date("invalid"), null as unknown as Date])(
    "rejects invalid clock %#",
    (instant) => {
      fails(
        () =>
          planStatusChange(
            task(),
            { action: "START", startAnyway: false },
            instant,
          ),
        "INVALID_INPUT",
      );
      fails(
        () =>
          planBlockChange(
            task(),
            { action: "BLOCK", reason: "Waiting" },
            instant,
          ),
        "INVALID_INPUT",
      );
    },
  );
});

describe("first start, review and reopening", () => {
  test.each(["START", "RETURN"] as const)(
    "%s initializes once and preserves the first start",
    (action) => {
      const input: TaskStatusInput =
        action === "START"
          ? { action, startAnyway: false }
          : { action, comment: "Revise this" };
      const status = action === "START" ? "TODO" : "IN_REVIEW";
      expect(
        planStatusChange(task({ status }), input, now).data.startedAt,
      ).toEqual(now);
      expect(
        planStatusChange(task({ status, startedAt: earlier }), input, now).data
          .startedAt,
      ).toEqual(earlier);
    },
  );
  test("requires the service-resolved reviewer even if input named one", () => {
    const value = task({ status: "IN_PROGRESS" });
    const input: TaskStatusInput = {
      action: "SEND_FOR_REVIEW",
      reviewerId: "reviewer",
    };
    fails(() => planStatusChange(value, input, now), "INVALID_INPUT");
    fails(() => planStatusChange(value, input, now, " "), "INVALID_INPUT");
    expect(planStatusChange(value, input, now, "reviewer").data).toEqual({
      status: "IN_REVIEW",
      reviewerId: "reviewer",
    });
  });
  test("RETURN leaves Comment/COMMENTED persistence to the service", () => {
    const result = planStatusChange(
      task({ status: "IN_REVIEW", startedAt: earlier }),
      { action: "RETURN", comment: "**Revise**" },
      now,
    );
    expect(result.events).toEqual([
      {
        type: "STATUS_CHANGED",
        data: { from: "IN_REVIEW", to: "IN_PROGRESS", action: "RETURN" },
      },
    ]);
  });
  test.each(["DONE", "DROPPED"] as const)(
    "reopens %s with closing state cleared and start history retained",
    (status) => {
      const value = task({
        status,
        completedAt: earlier,
        droppedAt: earlier,
        dropReason: "Historical reason",
        startedAt: earlier,
      });
      const result = planStatusChange(value, { action: "REOPEN" }, now);
      expect({ ...value, ...result.data }).toMatchObject({
        status: "TODO",
        completedAt: null,
        droppedAt: null,
        dropReason: null,
        startedAt: earlier,
      });
      expect(result.events).toEqual([
        {
          type: "REOPENED",
          data: { from: status, to: "TODO", action: "REOPEN" },
        },
      ]);
    },
  );
  test.each([
    { status: "TODO", input: commands[0] },
    { status: "IN_PROGRESS", input: commands[1] },
    { status: "IN_PROGRESS", input: commands[3] },
    { status: "IN_REVIEW", input: commands[5] },
  ] as const)(
    "open $input.action preserves blocking and planning",
    ({ status, input }) => {
      const value = task({
        status,
        isBlocked: true,
        blockedReason: "Waiting",
        blockedSince: earlier,
        plannedDate: due,
        startedAt: earlier,
      });
      const result = planStatusChange(value, input, now, "reviewer");
      expect({ ...value, ...result.data }).toMatchObject({
        isBlocked: true,
        blockedReason: "Waiting",
        blockedSince: earlier,
        plannedDate: due,
        startedAt: earlier,
      });
      expect(result.events).toHaveLength(1);
    },
  );
});

describe("closing cleanup and completion snapshots", () => {
  test.each([
    { status: "TODO", input: commands[2] },
    { status: "IN_REVIEW", input: commands[4] },
    { status: "IN_PROGRESS", input: commands[6] },
  ] as const)(
    "$input.action clears blocking and future planning atomically",
    ({ status, input }) => {
      const value = task({
        status,
        isBlocked: true,
        blockedReason: "Waiting",
        blockedSince: earlier,
        plannedDate: due,
      });
      const result = planStatusChange(value, input, now);
      expect(result.data).toMatchObject({
        isBlocked: false,
        blockedReason: null,
        blockedSince: null,
        plannedDate: null,
      });
      expect(result.events[0].data.clearedPlannedDate).toBe("2026-10-29");
      expect(result.events[1]).toEqual({
        type: "UNBLOCKED",
        data: { durationMs: 3_600_000, byClosing: true },
      });
      expect(result.data.completedAt).toEqual(
        input.action === "DROP" ? null : now,
      );
      expect(result.data.droppedAt).toEqual(
        input.action === "DROP" ? now : null,
      );
    },
  );
  test.each([null, "2026-10-27", "2026-10-28", "2026-10-29"])(
    "preserves past/today and clears only future date %s",
    (date) => {
      const plannedDate = date ? calendarDateToStorage(date) : null;
      const result = planStatusChange(
        task({ plannedDate }),
        { action: "COMPLETE" },
        new Date("2026-10-27T22:30:00Z"),
      );
      expect({ ...task({ plannedDate }), ...result.data }.plannedDate).toEqual(
        date === "2026-10-29" ? null : plannedDate,
      );
      expect(result.events[0].data.clearedPlannedDate).toBe(
        date === "2026-10-29" ? date : undefined,
      );
    },
  );
  test.each(["16:30", null])(
    "DONE captures immutable effective deadline for due time %s",
    (dueTime) => {
      const result = planStatusChange(
        task({ dueTime }),
        { action: "COMPLETE" },
        now,
      );
      expect(result.events[0].data.completion).toEqual({
        ownerId: "owner",
        dueDate: "2026-10-29",
        dueTime,
        deadlineAt: dueTime
          ? "2026-10-29T13:30:00.000Z"
          : "2026-10-29T20:59:00.000Z",
      });
      expect(result.data).toMatchObject({
        status: "DONE",
        completedAt: now,
        droppedAt: null,
        dropReason: null,
      });
    },
  );
  test("rejects invalid planned-date storage before yielding a closing plan", () => {
    fails(
      () =>
        planStatusChange(
          task({ plannedDate: new Date("invalid") }),
          { action: "COMPLETE" },
          now,
        ),
      "INVALID_INPUT",
    );
  });
});

describe("blocking contract", () => {
  const cases = states.flatMap((status) =>
    acceptances.flatMap((acceptance) =>
      [false, true].flatMap((isBlocked) =>
        ["BLOCK", "UNBLOCK"].map((action) => ({
          status,
          acceptance,
          isBlocked,
          action,
        })),
      ),
    ),
  );
  test.each(cases)(
    "$action from $status/$acceptance/blocked=$isBlocked",
    ({ status, acceptance, isBlocked, action }) => {
      const input = taskBlockInputSchema.parse(
        action === "BLOCK" ? { action, reason: "Waiting" } : { action },
      );
      const value = task({
        status,
        acceptance,
        isBlocked,
        blockedReason: isBlocked ? "Waiting" : null,
        blockedSince: isBlocked ? earlier : null,
      });
      const valid =
        acceptance === "ACCEPTED" &&
        ["TODO", "IN_PROGRESS", "IN_REVIEW"].includes(status) &&
        (action === "BLOCK" ? !isBlocked : isBlocked);
      if (!valid) {
        fails(() => planBlockChange(value, input, now), "CONFLICT");
        return;
      }
      const result = planBlockChange(value, input, now);
      expect(result.data).toEqual(
        action === "BLOCK"
          ? { isBlocked: true, blockedReason: "Waiting", blockedSince: now }
          : { isBlocked: false, blockedReason: null, blockedSince: null },
      );
      expect(result.events).toEqual(
        action === "BLOCK"
          ? [{ type: "BLOCKED", data: { reason: "Waiting" } }]
          : [{ type: "UNBLOCKED", data: { durationMs: 3_600_000 } }],
      );
    },
  );
  test("blocking requires the accepted due-date invariant", () => {
    fails(
      () =>
        planBlockChange(
          task({ dueDate: null }),
          { action: "BLOCK", reason: "Waiting" },
          now,
        ),
      "INVALID_INPUT",
    );
  });
  test.each([null, new Date("invalid"), new Date("2026-10-28T07:00:00.001Z")])(
    "invalid blockedSince %# prevents unblocking and closing",
    (blockedSince) => {
      const value = task({
        isBlocked: true,
        blockedReason: "Waiting",
        blockedSince,
      });
      fails(
        () => planBlockChange(value, { action: "UNBLOCK" }, now),
        "CONFLICT",
      );
      fails(
        () => planStatusChange(value, { action: "COMPLETE" }, now),
        "CONFLICT",
      );
    },
  );
  test("zero-duration unblock and automatic close are valid", () => {
    const value = task({
      isBlocked: true,
      blockedReason: "Waiting",
      blockedSince: now,
    });
    expect(
      planBlockChange(value, { action: "UNBLOCK" }, now).events[0].data,
    ).toEqual({ durationMs: 0 });
    expect(
      planStatusChange(value, { action: "COMPLETE" }, now).events[1].data,
    ).toEqual({ durationMs: 0, byClosing: true });
  });
  test("never mutates task, command or supplied Date objects", () => {
    const value = Object.freeze(
      task({
        isBlocked: true,
        blockedReason: "Waiting",
        blockedSince: earlier,
        plannedDate: due,
      }),
    );
    const input = Object.freeze({ action: "COMPLETE" } as const);
    const before = JSON.stringify({ value, input, now });
    planStatusChange(value, input, now);
    planBlockChange(value, Object.freeze({ action: "UNBLOCK" } as const), now);
    expect(JSON.stringify({ value, input, now })).toBe(before);
  });
});
