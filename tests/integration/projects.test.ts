import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import type { Actor } from "../../src/server/auth/permissions";
import { parseCapture } from "../../src/lib/capture";
import { fixedClock } from "../../src/lib/clock";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  setProjectArchived,
  setProjectPinned,
  updateProject,
  type ProjectErrorCode,
} from "../../src/server/services/projects";
import {
  createTask,
  getTask,
  updateTask,
} from "../../src/server/services/tasks";
import { readShellData } from "../../src/server/services/shell";
import {
  before,
  instant,
  clock,
  roles,
  roleNames,
  fingerprint,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("projects");
const { database, prefix, fixtureTask, withSetting, wrappedTransactions } =
  fixtures;
const ownedProjects = new Set<string>();
let actors: TaskActors;
let sequence = 0;
const later = fixedClock(new Date(instant.getTime() + 60000));

async function cleanup() {
  await database.task.deleteMany({
    where: {
      OR: [
        { id: { startsWith: prefix } },
        { creatorId: { startsWith: prefix } },
      ],
    },
  });
  await database.recurrence.deleteMany({
    where: { id: { startsWith: prefix } },
  });
  await database.project.deleteMany({
    where: {
      OR: [
        { id: { startsWith: prefix } },
        { ownerId: { startsWith: prefix } },
        { id: { in: [...ownedProjects] } },
      ],
    },
  });
  await fixtures.cleanup();
  await database.department.deleteMany({
    where: { id: { startsWith: prefix } },
  });
  ownedProjects.clear();
}
beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(cleanup);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await database.$disconnect();
  }
});

async function project(
  input: Record<string, unknown> = {},
  actor: Actor = actors.owner,
) {
  const created = await createProject(
    database,
    actor,
    { name: `${prefix}-project-${sequence++}`, ...input },
    clock,
  );
  expect(created.name.startsWith(prefix)).toBe(true);
  ownedProjects.add(created.id);
  return created;
}
function detail(
  id: string,
  actor: Actor = actors.owner,
  filters: Record<string, unknown> = {},
) {
  return getProject(database, actor, id, filters, clock);
}
function listing(
  actor: Actor = actors.owner,
  filters: Record<string, unknown> = {},
) {
  return listProjects(database, actor, filters, clock);
}
function events(id: string) {
  return database.activity.findMany({
    where: { projectId: id },
    orderBy: { id: "asc" },
  });
}
function department(name: string) {
  const id = `${prefix}-department-${sequence++}`;
  return database.department.create({
    data: { id, slug: id, nameEn: name, nameAr: "قسم تجريبي" },
  });
}
async function snapshot(id: string) {
  const [record, activity, tasks, pins] = await Promise.all([
    database.project.findUnique({
      where: { id },
      include: { departments: { orderBy: { id: "asc" } } },
    }),
    events(id),
    database.task.findMany({
      where: { projectId: id },
      orderBy: { id: "asc" },
    }),
    database.projectPin.findMany({
      where: { projectId: id },
      orderBy: [{ userId: "asc" }, { projectId: "asc" }],
    }),
  ]);
  return fingerprint({ record, activity, tasks, pins });
}
async function unchanged(
  id: string,
  work: () => Promise<unknown>,
  code: ProjectErrorCode,
) {
  const old = await snapshot(id);
  await expect(work()).rejects.toMatchObject({ code });
  expect(await snapshot(id)).toBe(old);
}

describe("projects on isolated PostgreSQL fixtures", () => {
  test.each(roles)(
    "%s creates an owned project with private-safe empty metrics and an atomic audit",
    async (role) => {
      const actor = actors[roleNames[role]];
      const created = await project({}, actor);
      expect(created).toMatchObject({
        owner: { id: actor.id, nameEn: actor.nameEn, nameAr: actor.nameAr },
        description: null,
        type: "STANDARD",
        eventDate: null,
        status: "ACTIVE",
        departments: [],
        pinned: false,
        createdAt: instant.toISOString(),
        updatedAt: instant.toISOString(),
        permissions: { edit: true, archive: true, delete: true },
        metrics: {
          done: 0,
          total: 0,
          inProgress: 0,
          inReview: 0,
          open: 0,
          progress: 0,
          health: { status: "ON_TRACK", reason: "ON_TRACK", count: 0 },
        },
      });
      expect(await events(created.id)).toMatchObject([
        {
          projectId: created.id,
          taskId: null,
          actorId: actor.id,
          type: "PROJECT_CREATED",
          createdAt: instant,
          data: { fields: [] },
        },
      ]);
      expect(Object.keys(created.owner).sort()).toEqual([
        "active",
        "id",
        "nameAr",
        "nameEn",
      ]);
    },
  );

  test("creation and edits preserve content while updating normalized search and department tags", async () => {
    const alpha = await department("Alpha"),
      beta = await department("Beta");
    const description = "  **Project context**\nوصف المشروع  ";
    const created = await project({
      name: `  ${prefix}-إِعداد الفعالية  `,
      description,
      type: "EVENT",
      eventDate: "2026-12-15",
      departmentIds: [beta.id, alpha.id],
    });
    expect(created.name).toBe(`${prefix}-إِعداد الفعالية`);
    expect(created.description).toBe(description);
    expect(created.eventDate).toBe("2026-12-15");
    expect(created.departments.map(({ id }) => id).sort()).toEqual(
      [alpha.id, beta.id].sort(),
    );
    const stored = await database.project.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(stored.eventDate?.toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect(stored.searchText).toContain("اعداد الفعاليه");
    const updated = await updateProject(
      database,
      actors.owner,
      created.id,
      {
        description: null,
        departmentIds: [alpha.id],
        name: `${prefix}-renamed`,
      },
      later,
    );
    expect(updated).toMatchObject({
      description: null,
      name: `${prefix}-renamed`,
      updatedAt: later.now().toISOString(),
    });
    expect(updated.departments.map(({ id }) => id)).toEqual([alpha.id]);
    expect(
      (await database.project.findUniqueOrThrow({ where: { id: created.id } }))
        .searchText,
    ).toBe(`${prefix}-renamed`);
    const audit = (await events(created.id)).find(
      (event) => event.type === "PROJECT_UPDATED",
    );
    expect(audit).toMatchObject({
      actorId: actors.owner.id,
      createdAt: later.now(),
      data: { fields: ["departmentIds", "description", "name"] },
    });
  });

  test("equivalent tag sets and undefined optional fields are no-ops", async () => {
    const alpha = await department("Alpha"),
      beta = await department("Beta");
    const created = await project({ departmentIds: [alpha.id, beta.id] });
    const old = await snapshot(created.id);
    const noop = await updateProject(
      database,
      actors.owner,
      created.id,
      { name: ` ${created.name} `, departmentIds: [beta.id, alpha.id] },
      later,
    );
    expect(noop.updatedAt).toBe(created.updatedAt);
    expect(await snapshot(created.id)).toBe(old);
    const updated = await updateProject(
      database,
      actors.owner,
      created.id,
      { name: undefined, description: "Changed context" },
      later,
    );
    expect(updated.name).toBe(created.name);
    expect(
      (await events(created.id)).filter(
        (event) => event.type === "PROJECT_UPDATED",
      ),
    ).toHaveLength(1);
  });

  test("new references must exist and chosen owners must be active", async () => {
    await database.user.update({
      where: { id: actors.reviewer.id },
      data: { active: false },
    });
    const baseline = await database.project.count({
      where: { ownerId: { startsWith: prefix } },
    });
    for (const input of [
      { ownerId: actors.reviewer.id },
      { ownerId: `${prefix}-missing` },
      { departmentIds: [`${prefix}-missing-department`] },
      { status: "ARCHIVED" },
      { creatorId: actors.owner.id },
    ])
      await expect(
        createProject(
          database,
          actors.owner,
          { name: `${prefix}-invalid`, ...input },
          clock,
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(
      await database.project.count({
        where: { ownerId: { startsWith: prefix } },
      }),
    ).toBe(baseline);
    const created = await project();
    for (const input of [
      { ownerId: actors.reviewer.id },
      { departmentIds: [`${prefix}-missing-department`] },
      { status: "ARCHIVED" },
      {},
    ])
      await unchanged(
        created.id,
        () => updateProject(database, actors.owner, created.id, input, clock),
        "INVALID_INPUT",
      );
  });

  test("ownership, not creation, grants a member edit/archive/delete rights", async () => {
    const created = await project({ ownerId: actors.requester.id });
    expect(created.permissions).toEqual({
      edit: false,
      archive: false,
      delete: false,
    });
    await unchanged(
      created.id,
      () =>
        updateProject(
          database,
          actors.owner,
          created.id,
          { description: "Forbidden edit" },
          clock,
        ),
      "FORBIDDEN",
    );
    await unchanged(
      created.id,
      () =>
        setProjectArchived(
          database,
          actors.owner,
          created.id,
          { archived: true },
          clock,
        ),
      "FORBIDDEN",
    );
    await unchanged(
      created.id,
      () => deleteProject(database, actors.owner, created.id, clock),
      "FORBIDDEN",
    );
    const transferred = await updateProject(
      database,
      actors.requester,
      created.id,
      { ownerId: actors.owner.id },
      later,
    );
    expect(transferred.owner.id).toBe(actors.owner.id);
    await unchanged(
      created.id,
      () =>
        updateProject(
          database,
          actors.requester,
          created.id,
          { description: "Stale ownership" },
          later,
        ),
      "FORBIDDEN",
    );
    expect(
      (
        await updateProject(
          database,
          actors.owner,
          created.id,
          { description: "Current owner" },
          later,
        )
      ).description,
    ).toBe("Current owner");
  });

  test.each(["manager", "executive", "admin"] as const)(
    "%s may edit, archive/restore and delete an empty project",
    async (persona) => {
      const created = await project();
      expect(
        (
          await updateProject(
            database,
            actors[persona],
            created.id,
            { description: "Managed update" },
            later,
          )
        ).description,
      ).toBe("Managed update");
      expect(
        (
          await setProjectArchived(
            database,
            actors[persona],
            created.id,
            { archived: true },
            later,
          )
        ).status,
      ).toBe("ARCHIVED");
      expect(
        (
          await setProjectArchived(
            database,
            actors[persona],
            created.id,
            { archived: false },
            later,
          )
        ).status,
      ).toBe("ACTIVE");
      expect(
        await deleteProject(database, actors[persona], created.id, later),
      ).toEqual({ id: created.id });
    },
  );

  test("fresh DB role/active state and a real session govern all operations", async () => {
    const created = await project();
    await expect(listProjects(database, null, {}, clock)).rejects.toMatchObject(
      { code: "UNAUTHENTICATED" },
    );
    await expect(
      getProject(database, null, created.id, {}, clock),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await unchanged(
      created.id,
      () =>
        createProject(database, null, { name: `${prefix}-anonymous` }, clock),
      "UNAUTHENTICATED",
    );
    await database.user.update({
      where: { id: actors.admin.id },
      data: { role: "MEMBER" },
    });
    await unchanged(
      created.id,
      () =>
        updateProject(
          database,
          actors.admin,
          created.id,
          { description: "Stale admin" },
          clock,
        ),
      "FORBIDDEN",
    );
    await unchanged(
      created.id,
      () =>
        setProjectArchived(
          database,
          actors.admin,
          created.id,
          { archived: true },
          clock,
        ),
      "FORBIDDEN",
    );
    await unchanged(
      created.id,
      () => deleteProject(database, actors.admin, created.id, clock),
      "FORBIDDEN",
    );
    await database.user.update({
      where: { id: actors.owner.id },
      data: { active: false },
    });
    await expect(detail(created.id, actors.owner)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await unchanged(
      created.id,
      () =>
        setProjectPinned(
          database,
          actors.owner,
          created.id,
          { pinned: true },
          clock,
        ),
      "FORBIDDEN",
    );
    await expect(
      detail(`${prefix}-absent`, actors.manager),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test("inactive historic owners remain readable and do not block an unrelated edit", async () => {
    const created = await project();
    await database.user.update({
      where: { id: actors.owner.id },
      data: { active: false },
    });
    const updated = await updateProject(
      database,
      actors.manager,
      created.id,
      { name: `${prefix}-historical`, ownerId: actors.owner.id },
      later,
    );
    expect(updated.owner.id).toBe(actors.owner.id);
    const read = await detail(created.id, actors.manager);
    expect(read.people.map(({ id }) => id)).toContain(actors.owner.id);
    expect(read.people.find(({ id }) => id === actors.owner.id)?.active).toBe(
      false,
    );
    expect(
      (await listing(actors.manager)).owners.map(({ id }) => id),
    ).not.toContain(actors.owner.id);
  });

  test("pins are self-scoped idempotent preferences without shared timestamps or audit", async () => {
    const created = await project();
    const oldEvents = fingerprint(await events(created.id));
    for (let repeat = 0; repeat < 2; repeat++)
      expect(
        (
          await setProjectPinned(
            database,
            actors.owner,
            created.id,
            { pinned: true },
            later,
          )
        ).pinned,
      ).toBe(true);
    expect(
      await database.projectPin.count({
        where: { userId: actors.owner.id, projectId: created.id },
      }),
    ).toBe(1);
    expect((await detail(created.id, actors.outsider)).pinned).toBe(false);
    await setProjectPinned(
      database,
      actors.outsider,
      created.id,
      { pinned: true },
      later,
    );
    await setProjectPinned(
      database,
      actors.outsider,
      created.id,
      { pinned: false },
      later,
    );
    expect((await detail(created.id)).pinned).toBe(true);
    expect(
      (
        await database.project.findUniqueOrThrow({ where: { id: created.id } })
      ).updatedAt.toISOString(),
    ).toBe(created.updatedAt);
    expect(fingerprint(await events(created.id))).toBe(oldEvents);
    await unchanged(
      created.id,
      () =>
        setProjectPinned(
          database,
          actors.outsider,
          created.id,
          { pinned: true, userId: actors.owner.id },
          clock,
        ),
      "INVALID_INPUT",
    );
  });

  test("archive/restore preserves work and pins while new task links require an active project", async () => {
    const created = await project();
    const task = await fixtureTask({ projectId: created.id });
    await setProjectPinned(
      database,
      actors.owner,
      created.id,
      { pinned: true },
      clock,
    );
    const originalTask = fingerprint(
      await database.task.findUnique({ where: { id: task.id } }),
    );
    const archived = await setProjectArchived(
      database,
      actors.owner,
      created.id,
      { archived: true },
      later,
    );
    expect(archived).toMatchObject({ status: "ARCHIVED", pinned: true });
    expect(
      fingerprint(await database.task.findUnique({ where: { id: task.id } })),
    ).toBe(originalTask);
    expect((await detail(created.id)).tasks.map(({ id }) => id)).toContain(
      task.id,
    );
    expect((await getTask(database, actors.owner, task.id)).projectId).toBe(
      created.id,
    );
    expect(
      (await readShellData(database, actors.owner)).pinnedProjects,
    ).toEqual([]);
    expect(
      (
        await setProjectPinned(
          database,
          actors.owner,
          created.id,
          { pinned: true },
          later,
        )
      ).pinned,
    ).toBe(true);
    await expect(
      createTask(
        database,
        actors.owner,
        { title: "Stale project selection", projectId: created.id },
        clock,
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(
      (
        await updateTask(
          database,
          actors.owner,
          task.id,
          { description: "Existing work remains editable" },
          later,
        )
      ).projectId,
    ).toBe(created.id);
    const archiveSnapshot = await snapshot(created.id);
    await setProjectArchived(
      database,
      actors.owner,
      created.id,
      { archived: true },
      later,
    );
    expect(await snapshot(created.id)).toBe(archiveSnapshot);
    const restored = await setProjectArchived(
      database,
      actors.owner,
      created.id,
      { archived: false },
      later,
    );
    expect(restored.status).toBe("ACTIVE");
    expect(
      (await readShellData(database, actors.owner)).pinnedProjects,
    ).toEqual([{ id: created.id, name: created.name }]);
    expect((await events(created.id)).map((event) => event.type)).toEqual(
      expect.arrayContaining(["PROJECT_ARCHIVED", "PROJECT_RESTORED"]),
    );
  });

  test("project and department filters compose with deterministic active/pinned/archive ordering", async () => {
    const alpha = await department("Alpha"),
      beta = await department("Beta");
    const own = await project({
      name: `${prefix}-Alpha`,
      departmentIds: [alpha.id],
    });
    const pinned = await project({
      name: `${prefix}-Zeta`,
      departmentIds: [alpha.id],
      type: "EVENT",
      eventDate: "2026-12-15",
    });
    const other = await project({
      name: `${prefix}-Other`,
      departmentIds: [beta.id],
      ownerId: actors.requester.id,
    });
    const archived = await project({
      name: `${prefix}-Archived`,
      departmentIds: [alpha.id],
    });
    await setProjectPinned(
      database,
      actors.owner,
      pinned.id,
      { pinned: true },
      clock,
    );
    await setProjectPinned(
      database,
      actors.owner,
      archived.id,
      { pinned: true },
      clock,
    );
    await setProjectArchived(
      database,
      actors.owner,
      archived.id,
      { archived: true },
      clock,
    );
    const result = await listing();
    const ownIds = new Set([own.id, pinned.id, other.id, archived.id]);
    const order = result.projects
      .filter(({ id }) => ownIds.has(id))
      .map(({ id }) => id);
    expect(order[0]).toBe(pinned.id);
    expect(order.at(-1)).toBe(archived.id);
    expect((await listing()).projects.map(({ id }) => id)).toEqual(
      result.projects.map(({ id }) => id),
    );
    expect(
      (
        await listing(actors.owner, {
          departmentId: alpha.id,
          type: "EVENT",
          mine: true,
        })
      ).projects.map(({ id }) => id),
    ).toEqual([pinned.id]);
    expect(
      (await listing(actors.owner, { mine: true })).projects.map(
        ({ id }) => id,
      ),
    ).not.toContain(other.id);
    expect(
      (await listing(actors.outsider, { departmentId: beta.id })).projects.map(
        ({ id }) => id,
      ),
    ).toEqual([other.id]);
    expect(result.departments.map(({ id }) => id)).toEqual(
      expect.arrayContaining([alpha.id, beta.id]),
    );
    await expect(
      listing(actors.owner, { ownerId: actors.owner.id }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  test("all derived counts, health and people exclude unaccepted and others' private work for every role", async () => {
    await withSetting("overdue.escalateAfterWD", 5, async () => {
      const created = await project();
      const done = await fixtureTask({
        projectId: created.id,
        status: "DONE",
        completedAt: before,
        ownerId: actors.creator.id,
      });
      const todo = await fixtureTask({
        projectId: created.id,
        ownerId: actors.requester.id,
      });
      const inProgress = await fixtureTask({
        projectId: created.id,
        status: "IN_PROGRESS",
        startedAt: before,
      });
      const dropped = await fixtureTask({
        projectId: created.id,
        status: "DROPPED",
        droppedAt: before,
        dropReason: "Fixture drop.",
        ownerId: actors.requester.id,
      });
      await database.taskHelper.create({
        data: { taskId: done.id, userId: actors.reviewer.id },
      });
      const hiddenDone = await fixtureTask({
        projectId: created.id,
        isPrivate: true,
        status: "DONE",
        completedAt: before,
        ownerId: actors.outsider.id,
      });
      const hiddenLate = await fixtureTask({
        projectId: created.id,
        isPrivate: true,
        ownerId: actors.outsider.id,
        dueDate: new Date("2026-10-01T00:00:00.000Z"),
        isBlocked: true,
        blockedReason: "Hidden fixture reason.",
        blockedSince: before,
      });
      await database.taskHelper.createMany({
        data: [hiddenDone, hiddenLate].map((task) => ({
          taskId: task.id,
          userId: actors.admin.id,
        })),
      });
      for (const acceptance of ["PENDING", "DECLINED"] as const) {
        const request = await fixtureTask({
          projectId: created.id,
          ownerId: actors.manager.id,
          acceptance,
          dueDate: null,
        });
        await database.taskHelper.create({
          data: { taskId: request.id, userId: actors.executive.id },
        });
      }
      const visibleIds = [done.id, todo.id, inProgress.id, dropped.id].sort();
      const people = [
        actors.owner.id,
        actors.creator.id,
        actors.requester.id,
        actors.reviewer.id,
      ].sort();
      for (const persona of [
        "owner",
        "creator",
        "manager",
        "executive",
        "admin",
      ] as const) {
        const read = await detail(created.id, actors[persona]);
        expect(read.tasks.map(({ id }) => id).sort()).toEqual(visibleIds);
        expect(read.people.map(({ id }) => id).sort()).toEqual(people);
        expect(read.metrics).toMatchObject({
          done: 1,
          total: 3,
          inProgress: 1,
          inReview: 0,
          open: 2,
          health: { status: "ON_TRACK", reason: "ON_TRACK", count: 0 },
        });
        expect(read.metrics.progress).toBeCloseTo(1 / 3);
        const summary = (await listing(actors[persona])).projects.find(
          ({ id }) => id === created.id,
        );
        expect(summary?.metrics).toEqual(read.metrics);
      }
      const personal = await detail(created.id, actors.outsider);
      expect(personal.metrics).toMatchObject({
        done: 2,
        total: 5,
        open: 3,
        health: { status: "OFF_TRACK", reason: "ESCALATED", count: 1 },
      });
      expect(personal.people.map(({ id }) => id).sort()).toEqual(
        [...people, actors.outsider.id, actors.admin.id].sort(),
      );
    });
  });

  test("task filters are open-work/date aware without changing the project's metrics or people", async () => {
    const created = await project();
    const earlier = await fixtureTask({
      projectId: created.id,
      dueDate: new Date("2026-10-25T00:00:00.000Z"),
    });
    const exact = await fixtureTask({
      projectId: created.id,
      dueDate: new Date("2026-10-28T00:00:00.000Z"),
      dueTime: "10:00",
      ownerId: actors.requester.id,
    });
    const beforeNow = await fixtureTask({
      projectId: created.id,
      dueDate: new Date("2026-10-28T00:00:00.000Z"),
      dueTime: "09:59",
      isBlocked: true,
      blockedReason: "Waiting.",
      blockedSince: before,
    });
    const weekEnd = await fixtureTask({ projectId: created.id });
    const laterTask = await fixtureTask({
      projectId: created.id,
      dueDate: new Date("2026-11-01T00:00:00.000Z"),
    });
    await fixtureTask({
      projectId: created.id,
      status: "DONE",
      completedAt: before,
    });
    const baseline = await detail(created.id);
    for (const [filters, expected] of [
      [{ due: "OVERDUE" }, [earlier.id, beforeNow.id]],
      [{ due: "WEEK" }, [earlier.id, exact.id, beforeNow.id, weekEnd.id]],
      [{ due: "LATER" }, [laterTask.id]],
      [{ blocked: true }, [beforeNow.id]],
      [{ ownerId: actors.requester.id, due: "WEEK" }, [exact.id]],
    ] as const) {
      const result = await detail(created.id, actors.owner, filters);
      expect(result.tasks.map(({ id }) => id).sort()).toEqual(
        [...expected].sort(),
      );
      expect(result.metrics).toEqual(baseline.metrics);
      expect(result.people).toEqual(baseline.people);
    }
    const friday = fixedClock(new Date("2026-10-30T07:00:00.000Z"));
    expect(
      (
        await getProject(
          database,
          actors.owner,
          created.id,
          { due: "WEEK" },
          friday,
        )
      ).tasks.map(({ id }) => id),
    ).toEqual([laterTask.id]);
    await expect(
      detail(created.id, actors.owner, { status: "TODO" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  test("event health uses the event date and effective deadlines without scheduled jobs", async () => {
    await withSetting("overdue.escalateAfterWD", 5, async () => {
      const created = await project({ type: "EVENT", eventDate: "2026-11-04" });
      await fixtureTask({
        projectId: created.id,
        dueDate: new Date("2026-10-27T00:00:00.000Z"),
      });
      expect((await detail(created.id)).metrics.health).toMatchObject({
        status: "OFF_TRACK",
        reason: "EVENT_OVERDUE",
      });
      expect(
        (
          await updateProject(
            database,
            actors.owner,
            created.id,
            { eventDate: "2026-11-12" },
            clock,
          )
        ).metrics.health,
      ).toMatchObject({ status: "AT_RISK", reason: "OVERDUE" });
    });
  });

  test.each([
    ["TODO", "ACCEPTED", false],
    ["IN_PROGRESS", "ACCEPTED", false],
    ["IN_REVIEW", "ACCEPTED", false],
    ["DONE", "ACCEPTED", false],
    ["DROPPED", "ACCEPTED", false],
    ["TODO", "PENDING", false],
    ["TODO", "DECLINED", false],
    ["TODO", "ACCEPTED", true],
  ] as const)(
    "delete blocks every linked task (%s/%s/private=%s) without exposing counts",
    async (status, acceptance, isPrivate) => {
      const created = await project();
      await fixtureTask({
        projectId: created.id,
        status,
        acceptance,
        isPrivate,
        ownerId: actors.outsider.id,
        dueDate:
          acceptance === "ACCEPTED"
            ? new Date("2026-10-29T00:00:00.000Z")
            : null,
        completedAt: status === "DONE" ? before : null,
        droppedAt: status === "DROPPED" ? before : null,
        dropReason: status === "DROPPED" ? "Fixture drop." : null,
      });
      await unchanged(
        created.id,
        () => deleteProject(database, actors.owner, created.id, clock),
        "CONFLICT",
      );
      const beforeManager = await snapshot(created.id);
      const error = await deleteProject(
        database,
        actors.manager,
        created.id,
        clock,
      ).catch((failure: unknown) => failure);
      expect(error).toMatchObject({ code: "CONFLICT", message: "CONFLICT" });
      expect(error).not.toHaveProperty("count");
      expect(error).not.toHaveProperty("taskIds");
      expect(await snapshot(created.id)).toBe(beforeManager);
    },
  );

  test("recurrence dependencies also prevent deletion without silently unlinking work", async () => {
    const created = await project();
    const recurring = await database.recurrence.create({
      data: {
        id: `${prefix}-recurrence`,
        projectId: created.id,
        ownerId: actors.owner.id,
        title: "Fixture recurrence",
        weekdays: [0],
        nextDate: new Date("2026-11-01T00:00:00.000Z"),
        active: false,
      },
    });
    await unchanged(
      created.id,
      () => deleteProject(database, actors.owner, created.id, clock),
      "CONFLICT",
    );
    expect(
      (
        await database.recurrence.findUniqueOrThrow({
          where: { id: recurring.id },
        })
      ).projectId,
    ).toBe(created.id);
  });

  test("empty deletion has no task-style time window, removes pins/joins and retains immutable audit", async () => {
    const tag = await department("Deletion tag");
    const created = await createProject(
      database,
      actors.owner,
      { name: `${prefix}-old-empty`, departmentIds: [tag.id] },
      fixedClock(before),
    );
    ownedProjects.add(created.id);
    await setProjectPinned(
      database,
      actors.owner,
      created.id,
      { pinned: true },
      clock,
    );
    await setProjectPinned(
      database,
      actors.requester,
      created.id,
      { pinned: true },
      clock,
    );
    const previous = await events(created.id);
    expect(
      await deleteProject(database, actors.owner, created.id, clock),
    ).toEqual({ id: created.id });
    expect(
      await database.project.findUnique({ where: { id: created.id } }),
    ).toBeNull();
    expect(
      await database.projectPin.count({ where: { projectId: created.id } }),
    ).toBe(0);
    expect(
      await database.department.findUnique({ where: { id: tag.id } }),
    ).not.toBeNull();
    const retained = await events(created.id);
    for (const entry of previous)
      expect(retained.find(({ id }) => id === entry.id)).toEqual(entry);
    expect(retained).toHaveLength(previous.length + 1);
    expect(
      retained.find((event) => event.type === "PROJECT_DELETED"),
    ).toMatchObject({ actorId: actors.owner.id, createdAt: instant });
    await expect(detail(created.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  test("project, department relations and audit roll back together on audit failure", async () => {
    const alpha = await department("Alpha"),
      beta = await department("Beta");
    const created = await project({ departmentIds: [alpha.id] });
    const failing = wrappedTransactions((transaction) => {
      const wrapped = Object.create(transaction) as Prisma.TransactionClient;
      const delegate = Object.create(
        transaction.activity,
      ) as typeof transaction.activity;
      const fail = () => {
        throw new Error("Project rollback fixture");
      };
      Object.defineProperties(delegate, {
        create: { value: fail },
        createMany: { value: fail },
      });
      Object.defineProperty(wrapped, "activity", { value: delegate });
      return wrapped;
    });
    await unchanged(
      created.id,
      () =>
        updateProject(
          failing,
          actors.owner,
          created.id,
          { name: `${prefix}-rollback`, departmentIds: [beta.id] },
          later,
        ),
      "UNAVAILABLE",
    );
  });

  test("same-clock concurrent project edits merge without lost fields or duplicate audit", async () => {
    const created = await project();
    let readers = 0;
    let release: () => void = () => undefined;
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const synchronized = wrappedTransactions((transaction) => {
      const wrapped = Object.create(transaction) as Prisma.TransactionClient;
      const delegate = Object.create(
        transaction.project,
      ) as typeof transaction.project;
      Object.defineProperty(delegate, "findUnique", {
        value: async (args: Prisma.ProjectFindUniqueArgs) => {
          const result = await transaction.project.findUnique(args);
          if (result?.id === created.id && readers < 2) {
            readers++;
            if (readers === 2) release();
            await bothRead;
          }
          return result;
        },
      });
      Object.defineProperty(wrapped, "project", { value: delegate });
      return wrapped;
    });
    await Promise.all([
      updateProject(
        synchronized,
        actors.owner,
        created.id,
        { name: `${prefix}-concurrent` },
        later,
      ),
      updateProject(
        synchronized,
        actors.owner,
        created.id,
        { description: "Concurrent description" },
        later,
      ),
    ]);
    expect(readers).toBe(2);
    expect(
      await database.project.findUnique({ where: { id: created.id } }),
    ).toMatchObject({
      name: `${prefix}-concurrent`,
      description: "Concurrent description",
      updatedAt: later.now(),
    });
    expect(
      (await events(created.id)).filter(
        (event) => event.type === "PROJECT_UPDATED",
      ),
    ).toHaveLength(2);
  });

  test("concurrent empty deletion and task creation never silently unlink new work", async () => {
    const created = await project();
    let readers = 0;
    let release: () => void = () => undefined;
    const bothRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function synchronize(id: string | undefined) {
      if (id === created.id && readers < 2) {
        readers++;
        if (readers === 2) release();
        await bothRead;
      }
    }
    const synchronized = wrappedTransactions((transaction) => {
      const wrapped = Object.create(transaction) as Prisma.TransactionClient;
      const delegate = Object.create(
        transaction.project,
      ) as typeof transaction.project;
      Object.defineProperties(delegate, {
        findUnique: {
          value: async (args: Prisma.ProjectFindUniqueArgs) => {
            const result = await transaction.project.findUnique(args);
            await synchronize(result?.id);
            return result;
          },
        },
        findFirst: {
          value: async (args: Prisma.ProjectFindFirstArgs) => {
            const result = await transaction.project.findFirst(args);
            await synchronize(result?.id);
            return result;
          },
        },
      });
      Object.defineProperty(wrapped, "project", { value: delegate });
      return wrapped;
    });
    const [deletion, creation] = await Promise.allSettled([
      deleteProject(synchronized, actors.owner, created.id, clock),
      createTask(
        synchronized,
        actors.owner,
        { title: "Concurrent linked work", projectId: created.id },
        clock,
      ),
    ]);
    expect(readers).toBe(2);
    expect(
      [deletion, creation].filter(({ status }) => status === "fulfilled"),
    ).toHaveLength(1);
    const storedProject = await database.project.findUnique({
      where: { id: created.id },
    });
    const storedTasks = await database.task.findMany({
      where: { creatorId: actors.owner.id },
      select: { id: true, projectId: true },
    });
    const history = await events(created.id);
    if (creation.status === "fulfilled") {
      expect(deletion).toMatchObject({
        status: "rejected",
        reason: { code: "CONFLICT" },
      });
      expect(storedProject?.id).toBe(created.id);
      expect(storedTasks).toEqual([
        { id: creation.value.id, projectId: created.id },
      ]);
      expect(history.filter(({ type }) => type === "CREATED")).toHaveLength(1);
      expect(history.some(({ type }) => type === "PROJECT_DELETED")).toBe(
        false,
      );
    } else {
      expect(deletion).toMatchObject({
        status: "fulfilled",
        value: { id: created.id },
      });
      expect(creation.reason).toHaveProperty("code");
      expect(["INVALID_INPUT", "CONFLICT"]).toContain(creation.reason.code);
      expect(storedProject).toBeNull();
      expect(storedTasks).toEqual([]);
      expect(
        history.filter(({ type }) => type === "PROJECT_DELETED"),
      ).toHaveLength(1);
      expect(history.some(({ type }) => type === "CREATED")).toBe(false);
    }
  });

  test.each(["en", "ar"] as const)(
    "%s parser project references persist through the task service",
    async (locale) => {
      const created = await project({
        name: `${prefix}-${locale === "ar" ? "فعالية" : "launch"}`,
      });
      const line =
        locale === "ar"
          ? `تجهيز الملخص #${created.name} بكرة`
          : `Prepare agenda #${created.name} tomorrow`;
      const parsed = parseCapture(line, {
        today: "2026-10-28",
        now: instant,
        currentUserId: actors.owner.id,
        users: Object.values(actors),
        projects: [created],
        holidays: new Set(),
        locale,
      });
      expect(parsed.needsResolution).toBe(false);
      expect(parsed.projectId).toBe(created.id);
      const task = await createTask(
        database,
        actors.owner,
        {
          title: parsed.title,
          ownerId: parsed.ownerId,
          projectId: parsed.projectId,
          dueDate: parsed.dueDate,
          dueTime: parsed.dueTime,
          priority: parsed.priority,
        },
        clock,
      );
      const read = await detail(created.id);
      expect(read.tasks.map(({ id }) => id)).toEqual([task.id]);
      expect(read.metrics).toMatchObject({ total: 1, open: 1, done: 0 });
      await setProjectArchived(
        database,
        actors.owner,
        created.id,
        { archived: true },
        clock,
      );
      await expect(
        createTask(
          database,
          actors.owner,
          { title: parsed.title, projectId: parsed.projectId },
          clock,
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      expect(
        parseCapture(line, {
          today: "2026-10-28",
          now: instant,
          currentUserId: actors.owner.id,
          users: Object.values(actors),
          projects: [{ ...created, status: "ARCHIVED" }],
          holidays: new Set(),
          locale,
        }).needsResolution,
      ).toBe(true);
    },
  );
});
