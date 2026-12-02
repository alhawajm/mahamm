import type { Prisma } from "../../generated/prisma/client";
import type {
  AdminDepartmentInput,
  AdminUserUpdate,
} from "../../lib/admin-settings";
import type { Clock } from "../../lib/clock";
import { can, type Actor } from "../auth/permissions";
import {
  taskActor,
  TaskError,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const userSelection = {
  id: true,
  email: true,
  nameEn: true,
  nameAr: true,
  role: true,
  active: true,
  departmentId: true,
} satisfies Prisma.UserSelect;

const departmentSelection = {
  id: true,
  nameEn: true,
  nameAr: true,
} satisfies Prisma.DepartmentSelect;

export function adminTransaction<T>(
  database: TaskDatabase,
  actor: Pick<Actor, "id"> | null,
  work: (transaction: Prisma.TransactionClient, current: Actor) => Promise<T>,
) {
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    if (!can(current, "admin.manage")) {
      throw new TaskError("FORBIDDEN");
    }
    return work(transaction, current);
  });
}

async function readAdminSettings(transaction: Prisma.TransactionClient) {
  const users = await transaction.user.findMany({
    select: userSelection,
    orderBy: [{ active: "desc" }, { nameEn: "asc" }, { id: "asc" }],
  });
  const departments = await transaction.department.findMany({
    select: departmentSelection,
    orderBy: [{ nameEn: "asc" }, { id: "asc" }],
  });
  return { users, departments };
}

export function getAdminSettings(database: TaskDatabase, actor: Actor | null) {
  return adminTransaction(database, actor, readAdminSettings);
}

export function updateAdminUser(
  database: TaskDatabase,
  actor: Actor | null,
  id: string,
  input: AdminUserUpdate,
  clock: Clock,
) {
  return adminTransaction(database, actor, async (transaction) => {
    const current = await transaction.user.findUnique({
      where: { id },
      select: { active: true, role: true, departmentId: true },
    });
    if (!current) throw new TaskError("NOT_FOUND");

    const role = input.role ?? current.role;
    const active = input.active ?? current.active;
    const departmentId =
      input.departmentId === undefined
        ? current.departmentId
        : input.departmentId;
    if (
      current.active &&
      current.role === "ADMIN" &&
      (!active || role !== "ADMIN")
    ) {
      const anotherAdmin = await transaction.user.findFirst({
        where: { id: { not: id }, role: "ADMIN", active: true },
        select: { id: true },
      });
      if (!anotherAdmin) throw new TaskError("CONFLICT");
    }

    if (
      departmentId !== current.departmentId &&
      departmentId !== null &&
      !(await transaction.department.findUnique({
        where: { id: departmentId },
        select: { id: true },
      }))
    ) {
      throw new TaskError("INVALID_INPUT");
    }

    if (
      role !== current.role ||
      active !== current.active ||
      departmentId !== current.departmentId
    ) {
      await transaction.user.update({
        where: { id },
        data: { role, active, departmentId, updatedAt: taskInstant(clock) },
      });
    }
    return readAdminSettings(transaction);
  });
}

function departmentSlug(name: string) {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

export function createAdminDepartment(
  database: TaskDatabase,
  actor: Actor | null,
  { nameEn, nameAr }: AdminDepartmentInput,
) {
  return adminTransaction(database, actor, async (transaction) => {
    await transaction.department.create({
      data: { nameEn, nameAr, slug: departmentSlug(nameEn) },
      select: { id: true },
    });
    return readAdminSettings(transaction);
  });
}

export function updateAdminDepartment(
  database: TaskDatabase,
  actor: Actor | null,
  id: string,
  { nameEn, nameAr }: AdminDepartmentInput,
) {
  return adminTransaction(database, actor, async (transaction) => {
    const department = await transaction.department.findUnique({
      where: { id },
      select: departmentSelection,
    });
    if (!department) throw new TaskError("NOT_FOUND");
    if (department.nameEn !== nameEn || department.nameAr !== nameAr) {
      await transaction.department.update({
        where: { id },
        data: { nameEn, nameAr },
        select: { id: true },
      });
    }
    return readAdminSettings(transaction);
  });
}
