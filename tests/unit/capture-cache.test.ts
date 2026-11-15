import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, test } from "vitest";
import {
  applyCaptureTaskCache,
  createOptimisticCaptureTask,
  lockProjectCache,
  removeCaptureTaskCache,
  restoreProjects,
  snapshotProjects,
} from "../../src/features/capture/cache";
import {
  lockProjectCache as lockExistingProjects,
  projectCacheKey,
  updateProjectCache,
} from "../../src/features/projects/cache";
import type {
  ProjectDetailDto,
  ProjectListDto,
  ProjectTaskFilters,
} from "../../src/lib/projects";
import {
  taskDtoSchema,
  type TaskCreateInput,
  type TaskDto,
} from "../../src/lib/tasks";

const actorId = "capture-actor";
const otherId = "another-actor";
const now = new Date("2026-10-28T07:00:00.000Z");
const clients = new Set<QueryClient>();
function client() {
  const value = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.add(value);
  return value;
}
afterEach(() => {
  for (const value of clients) value.clear();
  clients.clear();
});
function input(patch: Partial<TaskCreateInput> = {}): TaskCreateInput {
  return {
    title: "Prepare agenda",
    projectId: "project-a",
    priority: "NORMAL",
    isPrivate: false,
    assignDirectly: false,
    ...patch,
  };
}
function task(id: string, patch: Partial<TaskDto> = {}): TaskDto {
  return {
    id,
    title: "Fixture task",
    description: null,
    ownerId: actorId,
    creatorId: actorId,
    requesterId: actorId,
    projectId: "project-a",
    reviewerId: null,
    status: "TODO",
    acceptance: "ACCEPTED",
    priority: "NORMAL",
    dueDate: "2026-10-29",
    dueTime: null,
    plannedDate: null,
    isPrivate: false,
    isBlocked: false,
    blockedReason: null,
    blockedSince: null,
    rolloverCount: 0,
    lastActivityAt: "2026-10-28T06:00:00.000Z",
    startedAt: null,
    completedAt: null,
    droppedAt: null,
    dropReason: null,
    createdAt: "2026-10-28T06:00:00.000Z",
    updatedAt: "2026-10-28T06:00:00.000Z",
    ...patch,
  };
}
function detail(id = "project-a", tasks: TaskDto[] = []): ProjectDetailDto {
  return {
    id,
    name: id,
    description: null,
    owner: { id: otherId, nameEn: "Project owner", nameAr: null, active: true },
    departments: [],
    type: "STANDARD",
    eventDate: null,
    status: "ACTIVE",
    pinned: false,
    // Deliberately larger than the filtered row collection: these are global facts.
    metrics: {
      done: 40,
      total: 100,
      inProgress: 30,
      inReview: 10,
      open: 60,
      progress: 0.4,
      health: { status: "OFF_TRACK", reason: "ESCALATED", count: 4 },
    },
    permissions: { edit: false, archive: false, delete: false },
    createdAt: "2026-10-01T07:00:00.000Z",
    updatedAt: "2026-10-28T06:00:00.000Z",
    people: [
      { id: otherId, nameEn: "Project owner", nameAr: null, active: true },
    ],
    tasks,
  };
}
function key(
  filters: ProjectTaskFilters = { blocked: false },
  actor = actorId,
  projectId = "project-a",
) {
  return [...projectCacheKey(actor), "detail", projectId, filters] as const;
}
const rows = (cache: QueryClient, query = key()) =>
  cache.getQueryData<ProjectDetailDto>(query)?.tasks.map(({ id }) => id);

describe("optimistic capture task construction", () => {
  test("self capture uses a valid detached TODO DTO and work-week default date", () => {
    const draftInput = input({
      description: "Original description",
      requesterId: otherId,
      checklist: ["First step"],
      dueDate: null,
      isPrivate: true,
    });
    const value = createOptimisticCaptureTask(
      actorId,
      draftInput,
      "temporary-id",
      now,
    );
    expect(taskDtoSchema.parse(value)).toEqual(value);
    expect(value).toMatchObject({
      id: "temporary-id",
      title: draftInput.title,
      creatorId: actorId,
      requesterId: otherId,
      ownerId: actorId,
      acceptance: "ACCEPTED",
      status: "TODO",
      dueDate: "2026-10-29",
      dueTime: null,
      isPrivate: true,
      createdAt: now.toISOString(),
      lastActivityAt: now.toISOString(),
    });
    expect(value).not.toHaveProperty("checklist");
    expect(value).not.toHaveProperty("assignDirectly");
    draftInput.title = "Changed later";
    expect(value.title).toBe("Prepare agenda");
  });

  test("other-owner captures remain pending and preserve only explicit suggested dates", () => {
    const pending = createOptimisticCaptureTask(
      actorId,
      input({ ownerId: otherId, assignDirectly: true }),
      "pending-id",
      now,
    );
    expect(pending).toMatchObject({
      ownerId: otherId,
      creatorId: actorId,
      acceptance: "PENDING",
      dueDate: null,
    });
    expect(
      createOptimisticCaptureTask(
        actorId,
        input({ ownerId: otherId, dueDate: "2026-11-01", dueTime: "16:00" }),
        "dated-id",
        now,
      ),
    ).toMatchObject({
      acceptance: "PENDING",
      dueDate: "2026-11-01",
      dueTime: "16:00",
    });
  });

  test("Bahrain Friday/Saturday self defaults advance to the following Thursday", () => {
    for (const instant of [
      "2026-10-29T21:05:00.000Z",
      "2026-10-31T07:00:00.000Z",
    ])
      expect(
        createOptimisticCaptureTask(
          actorId,
          input(),
          "temporary-id",
          new Date(instant),
        ).dueDate,
      ).toBe("2026-11-05");
  });

  test("private non-self work, undated request times and invalid injected clocks cannot become optimistic rows", () => {
    expect(() =>
      createOptimisticCaptureTask(
        actorId,
        input({ ownerId: otherId, isPrivate: true }),
        "temporary-id",
        now,
      ),
    ).toThrow(RangeError);
    expect(() =>
      createOptimisticCaptureTask(
        actorId,
        input({ ownerId: otherId, dueTime: "16:00" }),
        "temporary-id",
        now,
      ),
    ).toThrow(RangeError);
    expect(() =>
      createOptimisticCaptureTask(
        actorId,
        input(),
        "temporary-id",
        new Date("invalid"),
      ),
    ).toThrow(RangeError);
    expect(() =>
      createOptimisticCaptureTask(" ", input(), "temporary-id", now),
    ).toThrow(RangeError);
    expect(() =>
      createOptimisticCaptureTask(actorId, input(), " ", now),
    ).toThrow(RangeError);
  });
});

describe("capture reconciliation respects privacy and project query scope", () => {
  test("accepted self-work appears only in matching actor/project detail caches", () => {
    const cache = client();
    const own = key();
    const foreign = key({ blocked: false }, otherId);
    const adjacent = key({ blocked: false }, `${actorId}-similar`);
    const otherProject = key({ blocked: false }, actorId, "project-b");
    const listKey = [...projectCacheKey(actorId), "list", { mine: false }];
    for (const query of [own, foreign, adjacent])
      cache.setQueryData(query, detail());
    cache.setQueryData(otherProject, detail("project-b"));
    const list: ProjectListDto = {
      projects: [detail()],
      owners: [],
      departments: [],
    };
    cache.setQueryData(listKey, list);
    cache.setQueryData(["tasks", otherId], {
      privateTitle: "Other actor's personal data",
    });
    const unchanged = [
      foreign,
      adjacent,
      otherProject,
      listKey,
      ["tasks", otherId],
    ];
    const originals = unchanged.map((query) => cache.getQueryData(query));
    const value = createOptimisticCaptureTask(
      actorId,
      input({ isPrivate: true }),
      "temporary-id",
      now,
    );

    applyCaptureTaskCache(cache, actorId, value, { now });

    expect(rows(cache)).toEqual([value.id]);
    unchanged.forEach((query, index) =>
      expect(cache.getQueryData(query)).toBe(originals[index]),
    );
  });

  test.each(["PENDING", "DECLINED"] as const)(
    "%s requests never enter accepted project work",
    (acceptance) => {
      const cache = client();
      cache.setQueryData(key(), detail());
      const original = cache.getQueryData(key());
      applyCaptureTaskCache(
        cache,
        actorId,
        task("request", { ownerId: otherId, acceptance }),
        { now },
      );
      expect(cache.getQueryData(key())).toBe(original);
      expect(rows(cache)).toEqual([]);
    },
  );

  test("foreign private task content is never inserted, even with an accepted DTO", () => {
    const cache = client();
    cache.setQueryData(key(), detail());
    applyCaptureTaskCache(
      cache,
      actorId,
      task("hidden", { isPrivate: true, ownerId: otherId }),
      { now },
    );
    expect(rows(cache)).toEqual([]);
  });

  test("a temporary row is replaced once, reordered by server creation time and detached from mutable inputs", () => {
    const cache = client();
    const existing = task("existing");
    const originalTasks = Object.freeze([Object.freeze(existing)]);
    const original = Object.freeze(
      detail("project-a", originalTasks as unknown as TaskDto[]),
    );
    cache.setQueryData(key(), original);
    const optimistic = createOptimisticCaptureTask(
      actorId,
      input(),
      "temporary",
      now,
    );
    applyCaptureTaskCache(cache, actorId, optimistic, { now });
    expect(rows(cache)).toEqual(["existing", "temporary"]);
    const saved = {
      ...optimistic,
      id: "saved",
      createdAt: "2026-10-28T05:00:00.000Z",
    };
    applyCaptureTaskCache(cache, actorId, saved, {
      now,
      replaceId: optimistic.id,
    });
    applyCaptureTaskCache(cache, actorId, saved, {
      now,
      replaceId: optimistic.id,
    });
    expect(rows(cache)).toEqual(["saved", "existing"]);
    saved.title = "Mutated after reconciliation";
    expect(cache.getQueryData<ProjectDetailDto>(key())?.tasks[0].title).toBe(
      "Prepare agenda",
    );
    expect(original.tasks).toEqual([existing]);
  });

  test("a pending acknowledgement removes a mistaken temporary self-row rather than promoting a request", () => {
    const cache = client();
    cache.setQueryData(key(), detail());
    applyCaptureTaskCache(cache, actorId, task("temporary"), { now });
    applyCaptureTaskCache(
      cache,
      actorId,
      task("request", { ownerId: otherId, acceptance: "PENDING" }),
      { now, replaceId: "temporary" },
    );
    expect(rows(cache)).toEqual([]);
  });

  test("a changed acknowledged project removes stale temporary copies from the previous project", () => {
    const cache = client();
    const other = key({ blocked: false }, actorId, "project-b");
    cache.setQueryData(key(), detail());
    cache.setQueryData(other, detail("project-b"));
    applyCaptureTaskCache(cache, actorId, task("temporary"), { now });
    applyCaptureTaskCache(
      cache,
      actorId,
      task("saved", { projectId: "project-b" }),
      { now, replaceId: "temporary" },
    );
    expect(rows(cache)).toEqual([]);
    expect(rows(cache, other)).toEqual(["saved"]);
  });

  test("no-project work and unloaded caches never create phantom project queries", () => {
    const cache = client();
    cache.setQueryData(key(), detail());
    const count = cache.getQueryCache().getAll().length;
    applyCaptureTaskCache(
      cache,
      actorId,
      task("unprojected", { projectId: null }),
      { now },
    );
    applyCaptureTaskCache(cache, "not-mounted", task("unmounted"), { now });
    expect(rows(cache)).toEqual([]);
    expect(cache.getQueryCache().getAll()).toHaveLength(count);
  });
});

describe("filtered rows never replace whole-project facts", () => {
  test.each([
    ["2026-10-28", "10:00", false, true, false],
    ["2026-10-28", "09:59", true, true, false],
    ["2026-11-01", null, false, false, true],
  ] as const)(
    "filters apply to %s at %s with exact-deadline semantics",
    (dueDate, dueTime, overdue, week, later) => {
      const cache = client();
      const filters: ProjectTaskFilters[] = [
        { blocked: false },
        { blocked: false, ownerId: actorId },
        { blocked: false, ownerId: otherId },
        { blocked: true },
        { blocked: false, due: "OVERDUE" },
        { blocked: false, due: "WEEK" },
        { blocked: false, due: "LATER" },
      ];
      for (const filter of filters) cache.setQueryData(key(filter), detail());
      const originals = filters.map((filter) =>
        cache.getQueryData<ProjectDetailDto>(key(filter))!,
      );
      const value = task("captured", { dueDate, dueTime });
      applyCaptureTaskCache(cache, actorId, value, { now });
      const expected = [true, true, false, false, overdue, week, later];
      filters.forEach((filter, index) => {
        const changed = cache.getQueryData<ProjectDetailDto>(key(filter))!;
        expect(changed.tasks.map(({ id }) => id)).toEqual(
          expected[index] ? [value.id] : [],
        );
        expect(changed.metrics).toBe(originals[index].metrics);
        expect(changed.people).toBe(originals[index].people);
        expect(changed.metrics.total).toBe(100);
      });
    },
  );

  test("weekend week filters use the next Sunday-through-Thursday window", () => {
    const cache = client();
    const weekly = key({ blocked: false, due: "WEEK" });
    cache.setQueryData(weekly, detail());
    const friday = new Date("2026-10-30T07:00:00.000Z");
    applyCaptureTaskCache(
      cache,
      actorId,
      task("friday", { dueDate: "2026-10-30" }),
      { now: friday },
    );
    applyCaptureTaskCache(
      cache,
      actorId,
      task("sunday", { dueDate: "2026-11-01" }),
      { now: friday },
    );
    expect(rows(cache, weekly)).toEqual(["sunday"]);
  });

  test("closed accepted history remains unfiltered but does not enter due or blocked-only work", () => {
    const cache = client();
    const weekly = key({ blocked: false, due: "WEEK" });
    const blocked = key({ blocked: true });
    for (const query of [key(), weekly, blocked])
      cache.setQueryData(query, detail());
    applyCaptureTaskCache(
      cache,
      actorId,
      task("closed", { status: "DONE", isBlocked: true }),
      { now },
    );
    expect(rows(cache)).toEqual(["closed"]);
    expect(rows(cache, weekly)).toEqual([]);
    expect(rows(cache, blocked)).toEqual([]);
  });
});

describe("Undo, rollback and the shared project lock", () => {
  test("Undo removes only this actor's row copies and preserves global summaries and other rows", () => {
    const cache = client();
    const selected = key({ blocked: false, due: "WEEK" });
    const foreign = key({ blocked: false }, otherId);
    for (const query of [key(), selected, foreign])
      cache.setQueryData(
        query,
        detail("project-a", [task("saved"), task("another")]),
      );
    const original = cache.getQueryData<ProjectDetailDto>(key())!;
    const other = cache.getQueryData(foreign);
    removeCaptureTaskCache(cache, actorId, "saved");
    expect(rows(cache)).toEqual(["another"]);
    expect(rows(cache, selected)).toEqual(["another"]);
    expect(cache.getQueryData(foreign)).toBe(other);
    expect(cache.getQueryData<ProjectDetailDto>(key())?.metrics).toBe(
      original.metrics,
    );
    expect(cache.getQueryData<ProjectDetailDto>(key())?.people).toBe(
      original.people,
    );
  });

  test("a rejected save restores all original actor data without rolling back someone else's newer cache", () => {
    const cache = client();
    const selected = key({ blocked: false, due: "WEEK" });
    const foreign = key({ blocked: false }, otherId);
    for (const query of [key(), selected, foreign])
      cache.setQueryData(query, detail("project-a", [task("original")]));
    const snapshot = snapshotProjects(cache, actorId);
    const before = snapshot.map(([, value]) => structuredClone(value));
    applyCaptureTaskCache(cache, actorId, task("temporary"), { now });
    removeCaptureTaskCache(cache, actorId, "original");
    applyCaptureTaskCache(
      cache,
      otherId,
      task("other-confirmed", { ownerId: otherId }),
      { now },
    );
    restoreProjects(cache, snapshot);
    snapshot.forEach(([query], index) =>
      expect(cache.getQueryData(query)).toEqual(before[index]),
    );
    expect(rows(cache, foreign)).toContain("other-confirmed");
  });

  test("capture waits on the existing project lock and rollback retains a preceding property edit", async () => {
    const cache = client();
    cache.setQueryData(key(), detail());
    const releaseProject = await lockExistingProjects(cache);
    let entered = false;
    const capture = (async () => {
      const releaseCapture = await lockProjectCache(cache);
      try {
        entered = true;
        const snapshot = snapshotProjects(cache, actorId);
        applyCaptureTaskCache(cache, actorId, task("temporary"), { now });
        restoreProjects(cache, snapshot);
      } finally {
        releaseCapture();
      }
    })();
    await Promise.resolve();
    expect(entered).toBe(false);
    updateProjectCache(cache, actorId, "project-a", (project) => ({
      ...project,
      name: "Confirmed property edit",
    }));
    releaseProject();
    await capture;
    expect(entered).toBe(true);
    expect(rows(cache)).toEqual([]);
    expect(cache.getQueryData<ProjectDetailDto>(key())?.name).toBe(
      "Confirmed property edit",
    );
  });
});
