import { expect, test } from "vitest";
import { buildDigestContent, type DigestCandidate } from "../../src/lib/digest";
import { calendarDateToStorage } from "../../src/lib/time";

const now = new Date("2026-10-28T07:00:00.000Z");
const recipient = "digest-recipient";

function candidate(
  id: string,
  draft: Partial<DigestCandidate> = {},
): DigestCandidate {
  return {
    id,
    title: id,
    ownerId: recipient,
    reviewerId: null,
    status: "TODO",
    acceptance: "ACCEPTED",
    priority: "NORMAL",
    dueDate: calendarDateToStorage("2026-10-28"),
    dueTime: null,
    createdAt: now,
    requester: { role: "MEMBER" },
    ...draft,
  };
}

test("uses the actual Bahrain deadline and gives review precedence", () => {
  const content = buildDigestContent(
    [
      candidate("today", { dueTime: "10:00" }),
      candidate("late", { dueTime: "09:59" }),
      candidate("review", {
        dueTime: "09:58",
        status: "IN_REVIEW",
        reviewerId: recipient,
      }),
      candidate("tomorrow", { dueDate: calendarDateToStorage("2026-10-29") }),
      candidate("outside", { ownerId: "another-user" }),
      candidate("closed", { status: "DONE" }),
      candidate("dropped", { status: "DROPPED" }),
      candidate("declined", { acceptance: "DECLINED" }),
      candidate("received", { acceptance: "PENDING", dueDate: null }),
      candidate("cancelled", { acceptance: "PENDING", status: "DROPPED" }),
      candidate("other-receiver", {
        acceptance: "PENDING",
        ownerId: "another-user",
      }),
    ],
    recipient,
    now,
    new Set(),
  );

  expect(content).toEqual({
    date: "2026-10-28",
    sections: [
      {
        kind: "requests",
        count: 1,
        items: [{ id: "received", title: "received" }],
      },
      { kind: "review", count: 1, items: [{ id: "review", title: "review" }] },
      { kind: "overdue", count: 1, items: [{ id: "late", title: "late" }] },
      { kind: "today", count: 1, items: [{ id: "today", title: "today" }] },
    ],
    remainingCount: 0,
  });
});

test("sorts requests with Chairman first and deadline work with urgency as a tie-break", () => {
  const content = buildDigestContent(
    [
      candidate("normal", { dueTime: "11:00" }),
      candidate("important", { dueTime: "11:00", priority: "URGENT" }),
      candidate("nearer", { dueTime: "10:15" }),
      candidate("latest", { acceptance: "PENDING" }),
      candidate("old-chairman", {
        acceptance: "PENDING",
        requester: { role: "EXECUTIVE" },
        createdAt: new Date("2026-10-26T06:00:00.000Z"),
      }),
      candidate("old-usual", {
        acceptance: "PENDING",
        createdAt: new Date("2026-10-27T06:00:00.000Z"),
      }),
      candidate("tie-a", { dueTime: "14:00" }),
      candidate("tie-b", { dueTime: "14:00" }),
      candidate("older", {
        dueTime: "14:00",
        createdAt: new Date("2026-10-26T07:00:00.000Z"),
      }),
    ],
    recipient,
    now,
    new Set(),
  );

  expect(
    content.sections.map(({ kind, items }) => [
      kind,
      items.map(({ id }) => id),
    ]),
  ).toEqual([
    ["requests", ["old-chairman", "latest", "old-usual"]],
    ["today", ["nearer", "important", "normal", "older", "tie-a", "tie-b"]],
  ]);
});

test("caps rows across sections and counts omitted tasks only once", () => {
  const date = calendarDateToStorage("2026-11-01");
  const sunday = new Date("2026-11-01T07:00:00.000Z");
  const late = Array.from({ length: 9 }, (_, index) =>
    candidate(`late-${index}`, { dueDate: date, dueTime: "09:00" }),
  );
  const content = buildDigestContent(
    [
      ...late,
      candidate("today", { dueDate: date }),
      candidate("unlisted", { dueDate: date }),
      candidate("moved-forward", {
        dueDate: calendarDateToStorage("2026-11-03"),
      }),
    ],
    recipient,
    sunday,
    new Set([...late.map(({ id }) => id), "moved-forward", "unlisted"]),
  );

  expect(
    content.sections.map(({ kind, count, items }) => [
      kind,
      count,
      items.length,
    ]),
  ).toEqual([
    ["overdue", 9, 9],
    ["today", 2, 1],
    ["rollovers", 11, 0],
  ]);
  expect(content.remainingCount).toBe(2);
});

test("returns an empty digest and rejects an invalid instant", () => {
  expect(buildDigestContent([], recipient, now, new Set())).toEqual({
    date: "2026-10-28",
    sections: [],
    remainingCount: 0,
  });
  expect(() =>
    buildDigestContent([], recipient, new Date(NaN), new Set()),
  ).toThrow(RangeError);
});
