import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { adminSettingsSchema } from "../../src/lib/admin-settings";
import { fixedClock } from "../../src/lib/clock";
import { getActiveIdentity } from "../../src/server/auth/identity";
import {
  createAdminDepartment,
  getAdminSettings,
  updateAdminDepartment,
  updateAdminUser,
} from "../../src/server/services/admin-settings";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("admin-settings");
const { database, fixtureProject, fixtureTask, prefix } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await fixtures.cleanup();
  await database.department.deleteMany({
    where: { slug: { startsWith: prefix } },
  });
});
afterAll(fixtures.dispose);

test("lists minimal account data and enforces current admin role for reads and writes", async () => {
  const result = adminSettingsSchema.parse(
    await getAdminSettings(database, actors.admin),
  );
  const account = result.users.find(({ id }) => id === actors.owner.id);
  expect(account).toEqual({
    id: actors.owner.id,
    email: actors.owner.email,
    nameEn: actors.owner.nameEn,
    nameAr: actors.owner.nameAr,
    role: "MEMBER",
    active: true,
    departmentId: null,
  });
  await expect(getAdminSettings(database, null)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  for (const actor of [actors.owner, actors.manager, actors.executive]) {
    await expect(getAdminSettings(database, actor)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      updateAdminUser(
        database,
        actor,
        actors.owner.id,
        { role: "ADMIN" },
        clock,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  }
  await expect(
    createAdminDepartment(database, actors.manager, {
      nameEn: `${prefix} denied`,
      nameAr: "إدارة",
    }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await database.user.update({
    where: { id: actors.admin.id },
    data: { role: "MANAGER" },
  });
  await expect(getAdminSettings(database, actors.admin)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await database.user.update({
    where: { id: actors.admin.id },
    data: { role: "ADMIN", active: false },
  });
  await expect(
    updateAdminDepartment(database, actors.admin, "missing", {
      nameEn: "Not available",
      nameAr: "إدارة",
    }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});

test("updates role and department, and deactivates without modifying identity or work", async () => {
  const task = await fixtureTask();
  const names = { nameEn: `${prefix} Operations`, nameAr: "العمليات" };
  const created = await createAdminDepartment(database, actors.admin, names);
  const department = created.departments.find(
    ({ nameEn }) => nameEn === names.nameEn,
  )!;
  expect(department).toMatchObject(names);
  await expect(
    updateAdminUser(
      database,
      actors.admin,
      "missing",
      { role: "ADMIN" },
      clock,
    ),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(
    updateAdminUser(
      database,
      actors.admin,
      actors.owner.id,
      {
        role: "EXECUTIVE",
        departmentId: "missing",
      },
      clock,
    ),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(
    await database.user.findUniqueOrThrow({ where: { id: actors.owner.id } }),
  ).toEqual(actors.owner);

  const update = await updateAdminUser(
    database,
    actors.admin,
    actors.owner.id,
    {
      role: "MANAGER",
      departmentId: department.id,
    },
    clock,
  );
  expect(update.users.find(({ id }) => id === actors.owner.id)).toMatchObject({
    role: "MANAGER",
    departmentId: department.id,
    active: true,
  });
  await expect(
    getActiveIdentity(database, actors.owner.id),
  ).resolves.toMatchObject({ role: "MANAGER" });
  const before = await database.user.findUniqueOrThrow({
    where: { id: actors.owner.id },
  });
  expect(before.updatedAt).toEqual(instant);
  await updateAdminUser(
    database,
    actors.admin,
    actors.owner.id,
    { role: "MANAGER" },
    fixedClock(new Date(instant.getTime() + 60_000)),
  );
  expect(
    await database.user.findUniqueOrThrow({ where: { id: actors.owner.id } }),
  ).toEqual(before);

  const result = await updateAdminUser(
    database,
    actors.admin,
    actors.owner.id,
    {
      active: false,
      departmentId: null,
    },
    clock,
  );
  expect(result.users.find(({ id }) => id === actors.owner.id)).toMatchObject({
    active: false,
    departmentId: null,
    role: "MANAGER",
  });
  expect(
    await database.user.findUniqueOrThrow({ where: { id: actors.owner.id } }),
  ).toMatchObject({
    microsoftOid: actors.owner.microsoftOid,
    email: actors.owner.email,
    nameEn: actors.owner.nameEn,
    createdAt: actors.owner.createdAt,
  });
  await expect(
    getActiveIdentity(database, actors.owner.id),
  ).resolves.toBeNull();
  expect(
    await database.task.findUniqueOrThrow({ where: { id: task.id } }),
  ).toEqual(task);
});

test("creates and renames both department labels without changing project or user tags", async () => {
  const names = { nameEn: `${prefix} Sales Team`, nameAr: "فريق المبيعات" };
  const created = await createAdminDepartment(database, actors.admin, names);
  const department = created.departments.find(
    ({ nameEn }) => nameEn === names.nameEn,
  )!;
  expect(department).toEqual({ ...names, id: expect.any(String) });
  const original = await database.department.findUniqueOrThrow({
    where: { id: department.id },
  });
  await expect(
    createAdminDepartment(database, actors.admin, {
      nameEn: `${prefix} sales-team`,
      nameAr: "قسم آخر",
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    updateAdminDepartment(database, actors.admin, "missing", names),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });

  const project = await fixtureProject("ACTIVE");
  await database.project.update({
    where: { id: project.id },
    data: { departments: { connect: { id: department.id } } },
  });
  await updateAdminUser(
    database,
    actors.admin,
    actors.owner.id,
    { departmentId: department.id },
    clock,
  );
  const labels = { nameEn: `${prefix} New Sales`, nameAr: "المبيعات الجديدة" };
  const updated = await updateAdminDepartment(
    database,
    actors.admin,
    department.id,
    labels,
  );
  expect(updated.departments).toContainEqual({ id: department.id, ...labels });
  expect(
    updated.users.find(({ id }) => id === actors.owner.id)?.departmentId,
  ).toBe(department.id);
  const current = await database.department.findUniqueOrThrow({
    where: { id: department.id },
    include: { projects: { select: { id: true } } },
  });
  expect(current).toMatchObject({
    ...labels,
    slug: original.slug,
    projects: [{ id: project.id }],
  });
  await expect(
    updateAdminDepartment(database, actors.admin, department.id, labels),
  ).resolves.toEqual(updated);
});

test("blocks the last-admin removal and serializes simultaneous removals", async () => {
  const others = await database.user.findMany({
    where: { id: { not: actors.admin.id }, role: "ADMIN", active: true },
    select: { id: true, updatedAt: true },
  });
  try {
    await database.user.updateMany({
      where: { id: { in: others.map(({ id }) => id) } },
      data: { active: false, updatedAt: instant },
    });
    for (const change of [{ active: false }, { role: "MEMBER" }] as const) {
      await expect(
        updateAdminUser(database, actors.admin, actors.admin.id, change, clock),
      ).rejects.toMatchObject({ code: "CONFLICT" });
    }

    const second = await database.user.update({
      where: { id: actors.manager.id },
      data: { role: "ADMIN" },
    });
    let readers = 0;
    let release: () => void = () => undefined;
    const sharedRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    const synchronized = fixtures.wrappedTransactions((transaction) => {
      const wrapper = Object.create(transaction) as Prisma.TransactionClient;
      const user = Object.create(transaction.user) as typeof transaction.user;
      Object.defineProperty(user, "findFirst", {
        value: async (args: Prisma.UserFindFirstArgs) => {
          const result = await transaction.user.findFirst(args);
          if (readers < 2) {
            readers++;
            if (readers === 2) release();
            await sharedRead;
          }
          return result;
        },
      });
      Object.defineProperty(wrapper, "user", { value: user });
      return wrapper;
    });
    const results = await Promise.allSettled([
      updateAdminUser(
        synchronized,
        actors.admin,
        actors.admin.id,
        { active: false },
        clock,
      ),
      updateAdminUser(
        synchronized,
        second,
        second.id,
        { role: "MEMBER" },
        clock,
      ),
    ]);
    expect(readers).toBe(2);
    expect(results.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected?.reason).toMatchObject({ code: "CONFLICT" });
    expect(
      await database.user.count({ where: { role: "ADMIN", active: true } }),
    ).toBe(1);
  } finally {
    await database.$transaction(
      others.map(({ id, updatedAt }) =>
        database.user.update({
          where: { id },
          data: { active: true, updatedAt },
        }),
      ),
    );
  }
});
