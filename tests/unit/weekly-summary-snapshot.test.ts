import { expect, test } from "vitest";
import {
  presentWeeklySummary,
  weeklySummarySnapshotSchema,
  type PublishedSummary,
} from "../../src/lib/weekly-summary-snapshot";
import { weeklySummarySchema } from "../../src/lib/weekly-summary";

type Task = PublishedSummary["snapshot"]["tasks"][number];
const now = new Date("2026-11-08T09:00:00Z");
const from = "2026-11-01";
const owner = "busy-owner";

function task(id: string, values: Partial<Task> = {}): Task {
  return {
    id,
    ownerId: owner,
    projectId: null,
    status: "TODO",
    dueDate: "2026-11-12",
    dueTime: null,
    isBlocked: false,
    blockedSince: null,
    lastActivityAt: "2026-10-29T08:00:00.000Z",
    rolloverCount: 0,
    ...values,
  };
}

function reportFixture(
  snapshot: Partial<PublishedSummary["snapshot"]>,
): PublishedSummary {
  return {
    weekStart: "2026-11-08",
    publishedAt: now,
    snapshot: weeklySummarySnapshotSchema.parse({
      version: 1,
      thresholds: {
        overdueEscalation: 5,
        staleOwner: 3,
        rolloverDecision: 3,
        workloadLimit: 1,
      },
      holidays: ["2026-11-01"],
      tasks: [],
      people: [],
      events: [],
      completions: [],
      decisions: null,
      ...snapshot,
    }),
  };
}

test("ranks seven shared signals and returns the five busiest projects by completions", () => {
  const tasks = [
    task("one", { dueDate: "2026-10-26" }),
    task("two", { dueDate: "2026-10-27" }),
    task("three", { rolloverCount: 3 }),
    task("four", {
      isBlocked: true,
      blockedSince: "2026-11-03T08:00:00.000Z",
    }),
    task("five"),
    task("hidden", { dueDate: "2026-10-25", isBlocked: true }),
  ];
  const events = [
    { id: "soon", date: "2026-11-14" },
    { id: "second", date: "2026-11-21" },
    { id: "third", date: "2026-11-22" },
    { id: "boundary", date: "2026-12-08" },
    { id: "after", date: "2026-12-09" },
    { id: "unlisted", date: null },
  ];
  const completions = Array.from({ length: 6 }, (_, index) => ({
    taskId: `done-${index}`,
    projectId: `project-${index}`,
    weekStart: from,
    onTime: index < 5,
  }));
  const recorded = reportFixture({
    tasks,
    events,
    people: ["missing", owner],
    completions,
  });
  const titles = new Map([
    ...tasks
      .filter(({ id }) => id !== "hidden")
      .map(({ id }) => [id, id] as const),
    ...completions.map(({ taskId }) => [taskId, taskId] as const),
  ]);
  const names = new Map([
    ...events
      .filter(({ id }) => id !== "unlisted")
      .map(({ id }) => [id, id] as const),
    ...completions.map(
      ({ projectId }, index) =>
        [projectId, String.fromCharCode(65 + index)] as const,
    ),
  ]);
  const report = presentWeeklySummary(recorded, null, {
    titles,
    names,
    people: new Map([[owner, { nameEn: "Sara", nameAr: "سارة" }]]),
  });
  expect(
    weeklySummarySchema.parse({ actorId: "viewer", report }).report,
  ).toEqual(report);
  expect(report.metrics).toEqual({
    done: { value: 6, change: 6 },
    onTime: { value: 83, change: null },
    late: { value: 2, change: null },
    blocked: { value: 1, change: null },
  });
  expect(report.attention.map(({ kind }) => kind)).toEqual([
    "ESCALATED",
    "ESCALATED",
    "ROLLOVER",
    "BLOCKED",
    "WORKLOAD",
    "EVENT",
    "EVENT",
  ]);
  expect(report.events.map(({ id }) => id)).toEqual([
    "soon",
    "second",
    "third",
    "boundary",
  ]);
  expect(report.highlights.map(({ name }) => name)).toEqual([
    "A",
    "B",
    "C",
    "D",
    "E",
  ]);
  expect(report.decisions).toBeNull();
});

test("shows unavailable rates and a recorded zero change distinctly", () => {
  const snapshot = reportFixture({});
  const report = presentWeeklySummary(snapshot, snapshot, {
    titles: new Map(),
    names: new Map(),
    people: new Map(),
  });
  expect(report.metrics).toEqual({
    done: { value: 0, change: 0 },
    onTime: { value: null, change: null },
    late: { value: 0, change: 0 },
    blocked: { value: 0, change: 0 },
  });
  expect(report.attention).toEqual([]);
});
