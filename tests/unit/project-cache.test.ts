import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, test } from "vitest";
import {
  lockProjectCache,
  orderProjects,
  projectCacheKey,
  restoreProjects,
  snapshotProjects,
  updateProjectCache,
} from "../../src/features/projects/cache";
import type {
  ProjectDepartment,
  ProjectDetailDto,
  ProjectDto,
  ProjectListDto,
  ProjectListInput,
  ProjectPerson,
  ProjectTaskFilters,
} from "../../src/lib/projects";
import type { TaskDto } from "../../src/lib/tasks";

const actorId = "cache-actor-a";
const otherId = "cache-actor-b";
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
function person(id: string): ProjectPerson {
  return { id, nameEn: id, nameAr: null, active: true };
}
const technology: ProjectDepartment = {
  id: "technology",
  slug: "technology",
  nameEn: "Technology",
  nameAr: "التقنية",
};
const marketing: ProjectDepartment = {
  id: "marketing",
  slug: "marketing",
  nameEn: "Marketing",
  nameAr: "التسويق",
};
function project(id: string, patch: Partial<ProjectDto> = {}): ProjectDto {
  return {
    id,
    name: id,
    description: null,
    owner: person(actorId),
    departments: [technology],
    type: "STANDARD",
    eventDate: null,
    status: "ACTIVE",
    pinned: false,
    metrics: {
      done: 0,
      total: 0,
      inProgress: 0,
      inReview: 0,
      open: 0,
      progress: 0,
      health: { status: "ON_TRACK", reason: "ON_TRACK", count: 0 },
    },
    permissions: { edit: true, archive: true, delete: true },
    createdAt: "2026-10-28T07:00:00.000Z",
    updatedAt: "2026-10-28T07:00:00.000Z",
    ...patch,
  };
}
function task(id: string, ownerId = actorId): TaskDto {
  return {
    id,
    title: `${ownerId} personal work`,
    description: null,
    ownerId,
    creatorId: ownerId,
    requesterId: ownerId,
    projectId: "shared-project",
    reviewerId: null,
    status: "TODO",
    acceptance: "ACCEPTED",
    priority: "NORMAL",
    dueDate: "2026-10-29",
    dueTime: null,
    plannedDate: null,
    isPrivate: true,
    isBlocked: false,
    blockedReason: null,
    blockedSince: null,
    rolloverCount: 0,
    lastActivityAt: "2026-10-28T07:00:00.000Z",
    startedAt: null,
    completedAt: null,
    droppedAt: null,
    dropReason: null,
    createdAt: "2026-10-28T07:00:00.000Z",
    updatedAt: "2026-10-28T07:00:00.000Z",
  };
}
function listKey(actor = actorId, filters: ProjectListInput = { mine: false }) {
  return [...projectCacheKey(actor), "list", filters] as const;
}
function detailKey(
  id: string,
  actor = actorId,
  filters: ProjectTaskFilters = { blocked: false },
) {
  return [...projectCacheKey(actor), "detail", id, filters] as const;
}
function listing(projects: ProjectDto[]): ProjectListDto {
  return {
    projects,
    departments: [technology, marketing],
    owners: [person(actorId), person(otherId)],
  };
}
function detail(
  value: ProjectDto,
  tasks: TaskDto[] = [],
  people = [value.owner],
): ProjectDetailDto {
  return { ...value, people, tasks };
}
function ids(value: ProjectListDto | undefined) {
  return value?.projects.map(({ id }) => id);
}
function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("project cache identity and detail preservation", () => {
  test("an actor mutation never updates another actor's private data or adjacent cache namespaces", () => {
    const cache = client();
    const shared = project("shared-project");
    const ownList = listKey();
    const otherList = listKey(otherId);
    const ownDetail = detailKey(shared.id);
    const otherDetail = detailKey(shared.id, otherId);
    const adjacentList = listKey(`${actorId}-similar`);
    cache.setQueryData(ownList, listing([shared]));
    cache.setQueryData(ownDetail, detail(shared, [task("own-secret")]));
    cache.setQueryData(otherList, listing([{ ...shared, pinned: true }]));
    cache.setQueryData(
      otherDetail,
      detail(shared, [task("other-secret", otherId)]),
    );
    cache.setQueryData(adjacentList, listing([shared]));
    cache.setQueryData(["settings", actorId], { theme: "DARK" });
    const untouched = [
      otherList,
      otherDetail,
      adjacentList,
      ["settings", actorId],
    ];
    const original = untouched.map((key) => cache.getQueryData(key));

    updateProjectCache(cache, actorId, shared.id, (previous) => ({
      ...previous,
      name: "Renamed",
      pinned: true,
    }));

    expect(
      cache.getQueryData<ProjectListDto>(ownList)?.projects[0],
    ).toMatchObject({ name: "Renamed", pinned: true });
    expect(cache.getQueryData<ProjectDetailDto>(ownDetail)?.tasks).toEqual([
      task("own-secret"),
    ]);
    untouched.forEach((key, index) =>
      expect(cache.getQueryData(key)).toBe(original[index]),
    );
    expect(
      cache.getQueryData<ProjectDetailDto>(otherDetail)?.tasks[0].title,
    ).toBe(`${otherId} personal work`);
  });

  test("server-confirmed properties preserve each detail's filtered tasks and project-wide People", () => {
    const cache = client();
    const original = project("shared-project");
    const selectedTask = task("selected-task");
    const otherTask = task("another-task");
    const people = [person(actorId), person("visible-helper")];
    const all = detailKey(original.id);
    const filtered = detailKey(original.id, actorId, {
      ownerId: actorId,
      blocked: true,
    });
    cache.setQueryData(
      all,
      detail(original, [selectedTask, otherTask], people),
    );
    cache.setQueryData(filtered, detail(original, [selectedTask], people));
    const beforeAll = cache.getQueryData<ProjectDetailDto>(all)!;
    const beforeFiltered = cache.getQueryData<ProjectDetailDto>(filtered)!;
    const confirmed = {
      ...original,
      name: "Confirmed name",
      status: "ARCHIVED" as const,
      departments: [marketing],
      updatedAt: "2026-10-28T07:01:00.000Z",
    };

    updateProjectCache(cache, actorId, original.id, () => confirmed);

    for (const [key, before] of [
      [all, beforeAll],
      [filtered, beforeFiltered],
    ] as const) {
      const after = cache.getQueryData<ProjectDetailDto>(key)!;
      expect(after).toMatchObject(confirmed);
      expect(after.tasks).toBe(before.tasks);
      expect(after.people).toBe(before.people);
    }
    expect(beforeFiltered.name).toBe(original.name);
  });

  test("optimistic deletion removes all list copies but retains an open detail until navigation", () => {
    const cache = client();
    const target = project("target");
    const remaining = project("remaining");
    const all = listKey();
    const mine = listKey(actorId, { mine: true });
    const opened = detailKey(target.id);
    const unrelated = detailKey(remaining.id);
    cache.setQueryData(all, listing([remaining, target]));
    cache.setQueryData(mine, listing([remaining, target]));
    cache.setQueryData(opened, detail(target, [task("keep-until-navigation")]));
    cache.setQueryData(unrelated, detail(remaining));
    const before = cache.getQueryData(opened);
    const other = cache.getQueryData(unrelated);

    updateProjectCache(cache, actorId, target.id, () => null);

    expect(ids(cache.getQueryData(all))).toEqual([remaining.id]);
    expect(ids(cache.getQueryData(mine))).toEqual([remaining.id]);
    expect(cache.getQueryData(opened)).toBe(before);
    expect(cache.getQueryData(unrelated)).toBe(other);
  });
});

describe("project lists stay ordered and filtered after mutations", () => {
  test("active pins precede active work, archives remain last and equal names use the identifier", () => {
    const rows = Object.freeze([
      project("archived", { name: "A", status: "ARCHIVED", pinned: true }),
      project("tie-b", { name: "Same" }),
      project("pin", { name: "Z", pinned: true }),
      project("tie-a", { name: "Same" }),
      project("active", { name: "A" }),
    ]);
    expect(orderProjects(rows).map(({ id }) => id)).toEqual([
      "pin",
      "active",
      "tie-a",
      "tie-b",
      "archived",
    ]);
    expect(rows.map(({ id }) => id)).toEqual([
      "archived",
      "tie-b",
      "pin",
      "tie-a",
      "active",
    ]);
    const cache = client();
    const key = listKey();
    cache.setQueryData(key, listing([...rows]));
    updateProjectCache(cache, actorId, "active", (previous) => ({
      ...previous,
      pinned: true,
    }));
    expect(ids(cache.getQueryData(key))).toEqual([
      "active",
      "pin",
      "tie-a",
      "tie-b",
      "archived",
    ]);
    updateProjectCache(cache, actorId, "active", (previous) => ({
      ...previous,
      status: "ARCHIVED",
    }));
    expect(ids(cache.getQueryData(key))).toEqual([
      "pin",
      "tie-a",
      "tie-b",
      "active",
      "archived",
    ]);
  });

  test("editing owner/type/tags moves a record into every matching cached list and out of old lists", () => {
    const cache = client();
    const target = project("moving", { owner: person(otherId) });
    const all = listKey();
    const old = listKey(actorId, {
      departmentId: technology.id,
      type: "STANDARD",
      mine: false,
    });
    const newFilters: ProjectListInput[] = [
      { departmentId: marketing.id, type: "EVENT", mine: true },
      { departmentId: marketing.id, mine: false },
      { type: "EVENT", mine: false },
      { mine: true },
    ];
    const rejectedFilters: ProjectListInput[] = [
      { departmentId: technology.id, type: "EVENT", mine: true },
      { departmentId: marketing.id, type: "STANDARD", mine: true },
    ];
    cache.setQueryData(all, listing([target]));
    cache.setQueryData(old, listing([target]));
    for (const filters of [...newFilters, ...rejectedFilters])
      cache.setQueryData(listKey(actorId, filters), listing([]));
    const changed = {
      ...target,
      owner: person(actorId),
      type: "EVENT" as const,
      departments: [marketing],
    };

    updateProjectCache(cache, actorId, target.id, () => changed);

    expect(ids(cache.getQueryData(old))).toEqual([]);
    for (const filters of newFilters)
      expect(ids(cache.getQueryData(listKey(actorId, filters)))).toEqual([
        target.id,
      ]);
    for (const filters of rejectedFilters)
      expect(ids(cache.getQueryData(listKey(actorId, filters)))).toEqual([]);
    expect(ids(cache.getQueryData(all))).toEqual([target.id]);
  });

  test("composed department/type/mine filters remove a project when any one condition stops matching", () => {
    const filters: ProjectListInput = {
      departmentId: marketing.id,
      type: "EVENT",
      mine: true,
    };
    for (const patch of [
      { owner: person(otherId) },
      { type: "STANDARD" as const },
      { departments: [technology] },
    ]) {
      const cache = client();
      const key = listKey(actorId, filters);
      const target = project("target", {
        type: "EVENT",
        departments: [marketing, technology],
      });
      cache.setQueryData(key, listing([target]));
      updateProjectCache(cache, actorId, target.id, (previous) => ({
        ...previous,
        ...patch,
      }));
      expect(ids(cache.getQueryData(key))).toEqual([]);
    }
  });

  test("matching records are never duplicated when a confirmed edit is applied repeatedly", () => {
    const cache = client();
    const target = project("target", { departments: [marketing, technology] });
    const key = listKey(actorId, { departmentId: marketing.id, mine: true });
    cache.setQueryData(key, listing([target]));
    for (let index = 0; index < 2; index++)
      updateProjectCache(cache, actorId, target.id, () => ({
        ...target,
        name: "Confirmed",
      }));
    expect(cache.getQueryData<ProjectListDto>(key)?.projects).toEqual([
      { ...target, name: "Confirmed" },
    ]);
  });

  test("a server-created real identifier enters matching empty lists without borrowing another actor's data", () => {
    const cache = client();
    const created = project("server-assigned-id", {
      type: "EVENT",
      departments: [marketing],
    });
    const all = listKey();
    const matching = listKey(actorId, {
      departmentId: marketing.id,
      type: "EVENT",
      mine: true,
    });
    const excluded = listKey(actorId, {
      departmentId: technology.id,
      mine: true,
    });
    const other = listKey(otherId);
    for (const key of [all, matching, excluded, other])
      cache.setQueryData(key, listing([]));
    const otherOriginal = cache.getQueryData(other);

    updateProjectCache(cache, actorId, created.id, () => created);
    expect(ids(cache.getQueryData(all))).toEqual([]);
    updateProjectCache(cache, actorId, created.id, () => created, created);

    expect(cache.getQueryData<ProjectListDto>(all)?.projects).toEqual([
      created,
    ]);
    expect(ids(cache.getQueryData(matching))).toEqual([created.id]);
    expect(ids(cache.getQueryData(excluded))).toEqual([]);
    expect(cache.getQueryData(other)).toBe(otherOriginal);
    expect(cache.getQueryData(detailKey(created.id))).toBeUndefined();
  });
});

describe("optimistic rollback and lifecycle locks", () => {
  test("snapshot rollback restores all actor lists/details while preserving another actor's later changes", () => {
    const cache = client();
    const target = project("shared-project");
    const all = listKey();
    const selected = listKey(actorId, {
      departmentId: technology.id,
      mine: true,
    });
    const opened = detailKey(target.id);
    const other = listKey(otherId);
    cache.setQueryData(all, listing([target]));
    cache.setQueryData(selected, listing([target]));
    cache.setQueryData(opened, detail(target, [task("private-original")]));
    cache.setQueryData(other, listing([target]));
    const original = snapshotProjects(cache, actorId);
    const originalData = original.map(([key]) =>
      structuredClone(cache.getQueryData(key)),
    );

    updateProjectCache(cache, actorId, target.id, (previous) => ({
      ...previous,
      name: "Optimistic",
      pinned: true,
    }));
    updateProjectCache(cache, actorId, target.id, () => null);
    updateProjectCache(cache, otherId, target.id, (previous) => ({
      ...previous,
      name: "Other actor confirmed",
    }));
    restoreProjects(cache, original);

    original.forEach(([key], index) =>
      expect(cache.getQueryData(key)).toEqual(originalData[index]),
    );
    expect(cache.getQueryData<ProjectListDto>(other)?.projects[0].name).toBe(
      "Other actor confirmed",
    );
    expect(original.map(([, value]) => value)).toEqual(originalData);
  });

  test("a failed first mutation rolls back before a queued mutation takes its own snapshot", async () => {
    const cache = client();
    const key = listKey();
    const target = project("target");
    cache.setQueryData(key, listing([target]));
    const firstEntered = deferred();
    const failFirst = deferred();
    const secondEntered = deferred();
    const finishSecond = deferred();
    const events: string[] = [];
    let secondStartName: string | undefined;
    const first = (async () => {
      const release = await lockProjectCache(cache);
      try {
        const snapshot = snapshotProjects(cache, actorId);
        updateProjectCache(cache, actorId, target.id, (previous) => ({
          ...previous,
          name: "First optimistic",
        }));
        events.push("first optimistic");
        firstEntered.resolve();
        await failFirst.promise;
        restoreProjects(cache, snapshot);
        events.push("first rollback");
      } finally {
        release();
      }
    })();
    await firstEntered.promise;
    const second = (async () => {
      const release = await lockProjectCache(cache);
      try {
        secondStartName =
          cache.getQueryData<ProjectListDto>(key)?.projects[0].name;
        updateProjectCache(cache, actorId, target.id, (previous) => ({
          ...previous,
          pinned: true,
        }));
        events.push("second optimistic");
        secondEntered.resolve();
        await finishSecond.promise;
        events.push("second confirmed");
      } finally {
        release();
      }
    })();
    await Promise.resolve();
    expect(events).toEqual(["first optimistic"]);
    failFirst.resolve();
    await secondEntered.promise;
    expect(secondStartName).toBe(target.name);
    finishSecond.resolve();
    await Promise.all([first, second]);
    expect(events).toEqual([
      "first optimistic",
      "first rollback",
      "second optimistic",
      "second confirmed",
    ]);
    expect(cache.getQueryData<ProjectListDto>(key)?.projects[0]).toEqual({
      ...target,
      pinned: true,
    });
  });

  test("the lock stays held through reconciliation, releases queued work in order and tolerates repeated release", async () => {
    const cache = client();
    const firstRelease = await lockProjectCache(cache);
    const acquired: string[] = [];
    const secondLock = lockProjectCache(cache).then((release) => {
      acquired.push("second");
      return release;
    });
    const thirdLock = lockProjectCache(cache).then((release) => {
      acquired.push("third");
      return release;
    });
    const serverFinished = deferred();
    const reconciliationStarted = deferred();
    const reconciliationFinished = deferred();
    const firstLifecycle = (async () => {
      await serverFinished.promise;
      reconciliationStarted.resolve();
      await reconciliationFinished.promise;
      firstRelease();
      firstRelease();
    })();
    serverFinished.resolve();
    await reconciliationStarted.promise;
    expect(acquired).toEqual([]);
    reconciliationFinished.resolve();
    const secondRelease = await secondLock;
    expect(acquired).toEqual(["second"]);
    secondRelease();
    const thirdRelease = await thirdLock;
    expect(acquired).toEqual(["second", "third"]);
    thirdRelease();
    await firstLifecycle;
  });

  test("a second QueryClient remains independent while the first client's lifecycle is held", async () => {
    const first = client();
    const second = client();
    const releaseFirst = await lockProjectCache(first);
    const releaseSecond = await lockProjectCache(second);
    const queued = lockProjectCache(first);
    releaseSecond();
    const releaseSecondAgain = await lockProjectCache(second);
    releaseSecondAgain();
    releaseFirst();
    const releaseQueued = await queued;
    releaseQueued();
  });
});
