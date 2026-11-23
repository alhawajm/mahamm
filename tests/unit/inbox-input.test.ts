import { describe, expect, test } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import {
  inboxActionSchema,
  inboxDtoSchema,
  readInboxLocation,
} from "../../src/lib/inbox";
import { isInboxEvent } from "../../src/server/services/inbox-actions";

describe("Inbox command input boundaries", () => {
  test.each([
    { action: "ACCEPT", dueDate: "2026-10-29" },
    { action: "DECLINE", reason: "NOT_MINE" },
    { action: "DECLINE", reason: "NO_CAPACITY" },
    { action: "DECLINE", reason: "NEED_INFO" },
    { action: "DECLINE", reason: "OTHER", note: "An explanation" },
    { action: "MERGE", targetId: "target" },
    { action: "ASK", body: "Which version?" },
    { action: "REPLY", body: "The latest version" },
    { action: "REASSIGN", ownerId: "person" },
    { action: "TAKE", dueDate: "2026-10-29" },
    { action: "DROP", reason: "No longer needed" },
  ])("accepts the explicit $action command", (command) => {
    expect(inboxActionSchema.safeParse(command).success).toBe(true);
  });

  test.each(
    [
      null,
      {},
      { action: "ACCEPT" },
      { action: "ACCEPT", dueDate: null },
      { action: "ACCEPT", dueDate: "2026-02-30" },
      { action: "ACCEPT", dueDate: "2026-10-29T00:00:00Z" },
      { action: "TAKE" },
      { action: "DECLINE", reason: "OTHER" },
      { action: "DECLINE", reason: "OTHER", note: " \n " },
      { action: "DECLINE", reason: "UNRECOGNIZED" },
      { action: "ASK", body: " " },
      { action: "REPLY", body: "bad\u0000body" },
      { action: "MERGE", targetId: " " },
      { action: "REASSIGN", ownerId: "bad\u0000id" },
      { action: "DROP", reason: "" },
      { action: "DROP", reason: "Cancelled", acceptance: "ACCEPTED" },
      { action: "ACCEPT", dueDate: "2026-10-29", actorId: "admin" },
    ].map((command) => [command]),
  )("rejects malformed or protected command data: %j", (command) => {
    expect(inboxActionSchema.safeParse(command).success).toBe(false);
  });

  test("trims reasons, comments and identifiers while retaining mixed script and Markdown", () => {
    expect(
      inboxActionSchema.parse({
        action: "ASK",
        body: "  **أي إصدار؟**\nWhich version?  ",
      }),
    ).toEqual({ action: "ASK", body: "**أي إصدار؟**\nWhich version?" });
    expect(
      inboxActionSchema.parse({ action: "MERGE", targetId: " target " }),
    ).toEqual({ action: "MERGE", targetId: "target" });
    expect(
      inboxActionSchema.parse({
        action: "DECLINE",
        reason: "OTHER",
        note: "  Explanation  ",
      }),
    ).toEqual({ action: "DECLINE", reason: "OTHER", note: "Explanation" });
  });

  test("requires an exact Ask cycle so stale or unrelated audit data cannot enable Reply", () => {
    expect(isInboxEvent({ action: "ASK", requestCycle: 0 }, "ASK", 0)).toBe(
      true,
    );
    expect(isInboxEvent({ action: "REASSIGN" }, "REASSIGN")).toBe(true);
    for (const value of [
      null,
      [],
      "ASK",
      0,
      true,
      {},
      { action: "ASK" },
      { action: "ASK", requestCycle: "0" },
      { action: "ASK", requestCycle: 1 },
      { action: "REPLY", requestCycle: 0 },
    ] satisfies Prisma.JsonValue[])
      expect(isInboxEvent(value, "ASK", 0)).toBe(false);
  });

  test("strict Inbox responses reject injected profile and internal task fields", () => {
    const dto = {
      now: "2026-10-28T07:00:00.000Z",
      today: "2026-10-28",
      defaultDueDate: "2026-10-29",
      holidays: [],
      workloadCount: 0,
      received: [],
      sent: [],
      people: [{ id: "person", nameEn: "Name", nameAr: null }],
      mergeTargets: [],
    };
    expect(inboxDtoSchema.safeParse(dto).success).toBe(true);
    expect(
      inboxDtoSchema.safeParse({ ...dto, searchText: "internal" }).success,
    ).toBe(false);
    expect(
      inboxDtoSchema.safeParse({
        ...dto,
        people: [{ ...dto.people[0], email: "private@example.invalid" }],
      }).success,
    ).toBe(false);
  });
});

describe("Inbox deep links", () => {
  test.each([
    ["", { tab: "received" }],
    ["task=request-1", { tab: "received" }],
    ["tab=unknown&task=request-1", { tab: "received" }],
    ["tab=sent&tab=received&task=request-1", { tab: "received" }],
    ["tab=sent", { tab: "sent" }],
    ["tab=sent&task=%20", { tab: "sent" }],
    ["tab=sent&task=invalid%00task", { tab: "sent" }],
    ["tab=sent&task=first&task=second", { tab: "sent" }],
    ["tab=received&task=request-1", { tab: "received", taskId: "request-1" }],
    ["tab=sent&task=request%2B1", { tab: "sent", taskId: "request+1" }],
  ])("resolves %j as %j", (search, expected) => {
    expect(readInboxLocation(new URLSearchParams(search))).toEqual(expected);
  });
});
