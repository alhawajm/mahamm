import { describe, expect, test } from "vitest";
import type { Task } from "../../src/generated/prisma/client";
import {
  taskCreateInputSchema,
  taskDto,
  taskDtoSchema,
  taskUpdateInputSchema,
} from "../../src/lib/tasks";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
} from "../../src/lib/time";

const instant = new Date("2026-10-28T07:00:00.000Z");
const rawTask: Task = {
  id: "task-input-fixture",
  title: "A mixed task مهمة",
  description: "  **Context**\nسياق  ",
  searchText: "internal search text",
  projectId: "project-fixture",
  ownerId: "owner-fixture",
  creatorId: "creator-fixture",
  requesterId: "requester-fixture",
  reviewerId: "reviewer-fixture",
  status: "IN_REVIEW",
  acceptance: "ACCEPTED",
  declineReason: null,
  declineNote: null,
  priority: "HIGH",
  dueDate: new Date("2026-10-29T00:00:00.000Z"),
  dueTime: "16:30",
  plannedDate: new Date("2026-10-28T00:00:00.000Z"),
  isPrivate: false,
  isBlocked: true,
  blockedReason: "Waiting for a decision",
  blockedSince: instant,
  rolloverCount: 2,
  lastActivityAt: instant,
  startedAt: instant,
  completedAt: instant,
  droppedAt: instant,
  dropReason: "A historical reason",
  duplicateOfId: "internal-duplicate",
  templateItemId: "internal-template",
  eventRequestBatchId: "internal-event-batch",
  recurrenceId: "internal-recurrence",
  sortKey: "internal-sort",
  createdAt: instant,
  updatedAt: instant,
};

describe("task input boundaries", () => {
  test("accepts ordered checklist text without client-controlled item state", () => {
    expect(
      taskCreateInputSchema.parse({
        title: "Capture",
        checklist: ["  First step  ", "الخطوة الثانية 🧪", "First step"],
      }).checklist,
    ).toEqual(["First step", "الخطوة الثانية 🧪", "First step"]);
    expect(
      taskCreateInputSchema.parse({ title: "Capture" }),
    ).not.toHaveProperty("checklist");
    expect(
      taskCreateInputSchema.parse({ title: "Capture", checklist: [] })
        .checklist,
    ).toEqual([]);
    expect(
      taskUpdateInputSchema.safeParse({ checklist: ["Step"] }).success,
    ).toBe(false);
  });

  test.each(
    [
      null,
      "Step",
      [""],
      [" \n"],
      ["a\u0000b"],
      [42],
      [{ text: "Step", done: true }],
    ].map((checklist) => [checklist]),
  )("rejects invalid or client-managed checklist items: %j", (checklist) => {
    expect(
      taskCreateInputSchema.safeParse({ title: "Capture", checklist }).success,
    ).toBe(false);
  });

  test("trims title and identifiers, preserving description and safe defaults", () => {
    const description = "  **Keep this context**\nسياق المهمة  ";
    expect(
      taskCreateInputSchema.parse({
        title: "  Prepare the report  ",
        ownerId: " owner ",
        requesterId: " requester ",
        projectId: " project ",
        description,
      }),
    ).toEqual({
      title: "Prepare the report",
      ownerId: "owner",
      requesterId: "requester",
      projectId: "project",
      description,
      priority: "NORMAL",
      isPrivate: false,
      assignDirectly: false,
    });
  });

  test("does not invent a product text-length limit", () => {
    expect(
      taskCreateInputSchema.safeParse({ title: "t".repeat(5000) }).success,
    ).toBe(true);
    expect(taskCreateInputSchema.parse({ title: "!" }).title).toBe("!");
  });

  test.each([undefined, null, {}, [], "", " \n\t ", 42])(
    "rejects an absent, empty or non-text title: %j",
    (title) => {
      expect(taskCreateInputSchema.safeParse({ title }).success).toBe(false);
    },
  );

  test.each(["title", "description", "ownerId", "requesterId", "projectId"])(
    "rejects NUL in %s",
    (field) => {
      expect(
        taskCreateInputSchema.safeParse({
          title: "Valid title",
          [field]: "before\u0000after",
        }).success,
      ).toBe(false);
      expect(
        taskUpdateInputSchema.safeParse({ [field]: "before\u0000after" })
          .success,
      ).toBe(false);
    },
  );

  test.each(["ownerId", "requesterId", "projectId"])(
    "rejects a blank %s",
    (field) => {
      expect(
        taskCreateInputSchema.safeParse({ title: "Task", [field]: " \t" })
          .success,
      ).toBe(false);
    },
  );

  test.each([
    "2026-02-29",
    "2026-04-31",
    "2026-00-01",
    "2026-13-01",
    "2026-10-00",
    "0000-01-01",
    "10000-01-01",
    "2026-1-01",
    "28/10/2026",
    "2026-10-28T00:00:00Z",
  ])("rejects a malformed or impossible date: %s", (dueDate) => {
    expect(
      taskCreateInputSchema.safeParse({ title: "Task", dueDate }).success,
    ).toBe(false);
    expect(taskUpdateInputSchema.safeParse({ dueDate }).success).toBe(false);
  });

  test.each(["2024-02-29", "0001-01-01", "9999-12-31"])(
    "accepts an exact real Gregorian date: %s",
    (dueDate) => {
      expect(
        taskCreateInputSchema.parse({ title: "Task", dueDate }).dueDate,
      ).toBe(dueDate);
    },
  );

  test.each(["24:00", "12:60", "4:00", "16:0", "4pm", " 16:00", ""])(
    "rejects a non-HH:mm time: %s",
    (dueTime) => {
      expect(
        taskCreateInputSchema.safeParse({ title: "Task", dueTime }).success,
      ).toBe(false);
    },
  );

  test.each(["00:00", "16:30", "23:59"])(
    "accepts a business-clock time: %s",
    (dueTime) => {
      expect(taskUpdateInputSchema.parse({ dueTime })).toEqual({ dueTime });
    },
  );

  test("supports explicit clearing of nullable editable fields", () => {
    const patch = {
      description: null,
      projectId: null,
      dueDate: null,
      dueTime: null,
    };
    expect(taskUpdateInputSchema.parse(patch)).toEqual(patch);
  });

  test.each([{}, { title: undefined }, null, [], "task"])(
    "rejects an empty or non-object patch: %j",
    (patch) => {
      expect(taskUpdateInputSchema.safeParse(patch).success).toBe(false);
    },
  );

  test.each([
    "creatorId",
    "reviewerId",
    "status",
    "acceptance",
    "isBlocked",
    "lastActivityAt",
    "createdAt",
    "searchText",
    "unexpected",
  ])("does not allow a protected field through create/update: %s", (field) => {
    expect(
      taskCreateInputSchema.safeParse({ title: "Task", [field]: "forged" })
        .success,
    ).toBe(false);
    expect(
      taskUpdateInputSchema.safeParse({ title: "Task", [field]: "forged" })
        .success,
    ).toBe(false);
  });

  test("direct assignment is explicit on create and cannot bypass an update", () => {
    expect(
      taskCreateInputSchema.parse({ title: "Task", assignDirectly: true })
        .assignDirectly,
    ).toBe(true);
    expect(
      taskUpdateInputSchema.safeParse({ assignDirectly: true }).success,
    ).toBe(false);
    for (const patch of [
      { priority: "CUSTOM" },
      { isPrivate: "true" },
      { ownerId: null },
    ])
      expect(taskUpdateInputSchema.safeParse(patch).success).toBe(false);
  });
});

describe("task transport boundary", () => {
  test("serializes dates and instants without exposing internal fields", () => {
    const dto = taskDto(rawTask);
    expect(taskDtoSchema.parse(dto)).toEqual(dto);
    expect(dto).toMatchObject({
      title: rawTask.title,
      description: rawTask.description,
      dueDate: "2026-10-29",
      plannedDate: "2026-10-28",
      dueTime: "16:30",
      blockedSince: instant.toISOString(),
      lastActivityAt: instant.toISOString(),
      startedAt: instant.toISOString(),
      completedAt: instant.toISOString(),
      droppedAt: instant.toISOString(),
      createdAt: instant.toISOString(),
      updatedAt: instant.toISOString(),
    });
    for (const field of [
      "searchText",
      "duplicateOfId",
      "templateItemId",
      "eventRequestBatchId",
      "recurrenceId",
      "sortKey",
      "declineReason",
      "declineNote",
    ])
      expect(dto).not.toHaveProperty(field);
    expect(
      taskDtoSchema.safeParse({ ...dto, searchText: "leak" }).success,
    ).toBe(false);
  });

  test("preserves nullable fields and rejects invalid outgoing primitives", () => {
    const dto = taskDto({
      ...rawTask,
      description: null,
      projectId: null,
      reviewerId: null,
      dueDate: null,
      dueTime: null,
      plannedDate: null,
      blockedReason: null,
      blockedSince: null,
      startedAt: null,
      completedAt: null,
      droppedAt: null,
      dropReason: null,
    });
    expect(taskDtoSchema.parse(dto)).toEqual(dto);
    for (const field of [
      "description",
      "projectId",
      "reviewerId",
      "dueDate",
      "dueTime",
      "plannedDate",
      "blockedReason",
      "blockedSince",
      "startedAt",
      "completedAt",
      "droppedAt",
      "dropReason",
    ])
      expect(dto).toHaveProperty(field, null);
    for (const patch of [
      { lastActivityAt: instant },
      { createdAt: "not-an-instant" },
      { rolloverCount: -1 },
      { status: "CUSTOM" },
    ])
      expect(taskDtoSchema.safeParse({ ...dto, ...patch }).success).toBe(false);
  });
});

describe("calendar dates at the PostgreSQL boundary", () => {
  test.each(["0001-01-01", "2024-02-29", "2026-10-28", "9999-12-31"])(
    "round-trips %s through a UTC date-column value",
    (date) => {
      const storage = calendarDateToStorage(date);
      expect(storage.toISOString()).toBe(`${date}T00:00:00.000Z`);
      expect(calendarDateFromStorage(storage)).toBe(date);
    },
  );
  test.each(["0000-01-01", "2026-02-29", "2026-10-32", "28/10/2026"])(
    "rejects invalid date-column input: %s",
    (date) => expect(() => calendarDateToStorage(date)).toThrow(RangeError),
  );
  test("rejects an invalid stored date", () => {
    expect(() => calendarDateFromStorage(new Date(Number.NaN))).toThrow(
      RangeError,
    );
    expect(() => calendarDateFromStorage(null as unknown as Date)).toThrow(
      RangeError,
    );
  });
});
