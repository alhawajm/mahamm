import type { Prisma, Task } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { normalizeForMatch } from "../../lib/capture/normalize";
import { projectMetrics } from "../../lib/project-metrics";
import {
  projectArchiveInputSchema,
  projectCreateInputSchema,
  projectListInputSchema,
  projectPinInputSchema,
  projectTaskFiltersSchema,
  projectUpdateInputSchema,
  type ProjectCreateInput,
  type ProjectDetailDto,
  type ProjectDto,
  type ProjectPerson,
  type ProjectTaskFilters,
  type ProjectUpdateInput,
} from "../../lib/projects";
import { taskDto } from "../../lib/tasks";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  deadlineInstant,
  endOfWorkWeek,
  startOfWorkWeek,
  todayInBusinessTz,
} from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  ProjectError,
  projectActor,
  projectId,
  projectInstant,
  projectTransaction,
  type ProjectDatabase,
} from "./project-transaction";

export {
  ProjectError,
  type ProjectDatabase,
  type ProjectErrorCode,
} from "./project-transaction";
const personSelect = {
  id: true,
  nameEn: true,
  nameAr: true,
  active: true,
} satisfies Prisma.UserSelect;
const include = {
  owner: { select: personSelect },
  departments: { orderBy: [{ slug: "asc" }, { id: "asc" }] },
} satisfies Prisma.ProjectInclude;
type ProjectRecord = Prisma.ProjectGetPayload<{ include: typeof include }>;
type MetricRow = Pick<
  Task,
  "status" | "acceptance" | "dueDate" | "dueTime" | "isBlocked"
>;
const metricSelect = {
  status: true,
  acceptance: true,
  dueDate: true,
  dueTime: true,
  isBlocked: true,
} satisfies Prisma.TaskSelect;
type Context = {
  now: Date;
  holidays: ReadonlySet<string>;
  escalateAfterWD: number;
};
const openStatuses = new Set(["TODO", "IN_PROGRESS", "IN_REVIEW"]);

async function context(
  transaction: Prisma.TransactionClient,
  now: Date,
): Promise<Context> {
  const [holidays, setting] = await Promise.all([
    transaction.holiday.findMany({ select: { date: true } }),
    transaction.setting.findUnique({
      where: { key: "overdue.escalateAfterWD" },
    }),
  ]);
  const threshold = setting?.value ?? 5;
  if (
    typeof threshold !== "number" ||
    !Number.isSafeInteger(threshold) ||
    threshold < 0
  )
    throw new ProjectError("UNAVAILABLE");
  return {
    now,
    holidays: new Set(
      holidays.map(({ date }) => calendarDateFromStorage(date)),
    ),
    escalateAfterWD: threshold,
  };
}

async function record(
  transaction: Prisma.TransactionClient,
  id: string,
): Promise<ProjectRecord> {
  const project = await transaction.project.findUnique({
    where: { id: projectId(id) },
    include,
  });
  if (!project) throw new ProjectError("NOT_FOUND");
  return project;
}

function taskScope(actor: Actor, id: string): Prisma.TaskWhereInput {
  return {
    AND: [visibleTasksWhere(actor), { projectId: id, acceptance: "ACCEPTED" }],
  };
}

async function dto(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  project: ProjectRecord,
  ctx: Context,
  tasks?: readonly MetricRow[],
): Promise<ProjectDto> {
  const [rows, pin] = await Promise.all([
    tasks ??
      transaction.task.findMany({
        where: taskScope(actor, project.id),
        select: metricSelect,
      }),
    transaction.projectPin.findUnique({
      where: { userId_projectId: { userId: actor.id, projectId: project.id } },
      select: { projectId: true },
    }),
  ]);
  return {
    id: project.id,
    name: project.name,
    description: project.description,
    owner: project.owner,
    departments: project.departments,
    type: project.type,
    eventDate: project.eventDate
      ? calendarDateFromStorage(project.eventDate)
      : null,
    status: project.status,
    pinned: !!pin,
    metrics: projectMetrics(
      rows.map((task) => ({
        ...task,
        dueDate: task.dueDate ? calendarDateFromStorage(task.dueDate) : null,
      })),
      {
        ...ctx,
        eventDate:
          project.type === "EVENT" && project.eventDate
            ? calendarDateFromStorage(project.eventDate)
            : null,
      },
    ),
    permissions: {
      edit: can(actor, "project.edit", project),
      archive: can(actor, "project.archive", project),
      delete: can(actor, "project.delete", project),
    },
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

async function references(
  transaction: Prisma.TransactionClient,
  values: Pick<ProjectUpdateInput, "ownerId" | "departmentIds">,
) {
  if (
    values.ownerId !== undefined &&
    !(await transaction.user.findFirst({
      where: { id: values.ownerId, active: true },
      select: { id: true },
    }))
  )
    throw new ProjectError("INVALID_INPUT");
  if (
    values.departmentIds !== undefined &&
    (await transaction.department.count({
      where: { id: { in: values.departmentIds } },
    })) !== values.departmentIds.length
  )
    throw new ProjectError("INVALID_INPUT");
}

async function audit(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  id: string,
  now: Date,
  type: string,
  fields: string[] = [],
) {
  await transaction.activity.create({
    data: {
      projectId: id,
      actorId: actor.id,
      type,
      data: { fields },
      createdAt: now,
    },
  });
}

export async function insertProject(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  values: ProjectCreateInput,
  now: Date,
  id?: string,
) {
  if (!can(actor, "project.create")) throw new ProjectError("FORBIDDEN");
  const ownerId = values.ownerId ?? actor.id;
  await references(transaction, {
    ownerId,
    departmentIds: values.departmentIds,
  });
  const project = await transaction.project.create({
    data: {
      ...(id && { id }),
      name: values.name,
      description: values.description ?? null,
      ownerId,
      type: values.type,
      eventDate: values.eventDate
        ? calendarDateToStorage(values.eventDate)
        : null,
      departments: { connect: values.departmentIds.map((id) => ({ id })) },
      searchText: normalizeForMatch(
        `${values.name} ${values.description ?? ""}`.trim(),
      ),
      createdAt: now,
      updatedAt: now,
    },
    include,
  });
  await audit(transaction, actor, project.id, now, "PROJECT_CREATED");
  return project;
}

export async function readProjectSummary(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  project: ProjectRecord | string,
  now: Date,
) {
  const row =
    typeof project === "string" ? await record(transaction, project) : project;
  return dto(transaction, actor, row, await context(transaction, now));
}

export async function createProject(
  database: ProjectDatabase,
  actor: Actor | null | undefined,
  input: unknown,
  clock: Clock,
): Promise<ProjectDto> {
  const parsed = projectCreateInputSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const now = projectInstant(clock);
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    const project = await insertProject(transaction, current, parsed.data, now);
    return readProjectSummary(transaction, current, project, now);
  });
}

export async function updateProject(
  database: ProjectDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<ProjectDto> {
  const parsed = projectUpdateInputSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const now = projectInstant(clock);
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    const project = await record(transaction, id);
    if (!can(current, "project.edit", project))
      throw new ProjectError("FORBIDDEN");
    const values = parsed.data;
    const changed: string[] = [];
    const data: Prisma.ProjectUpdateInput = {};
    for (const key of ["name", "description", "type"] as const) {
      if (values[key] !== undefined && values[key] !== project[key]) {
        if (key === "name") data.name = values.name;
        if (key === "description") data.description = values.description;
        if (key === "type") data.type = values.type;
        changed.push(key);
      }
    }
    if (values.ownerId !== undefined && values.ownerId !== project.ownerId) {
      data.owner = { connect: { id: values.ownerId } };
      changed.push("ownerId");
    }
    const oldDate = project.eventDate
      ? calendarDateFromStorage(project.eventDate)
      : null;
    if (values.eventDate !== undefined && values.eventDate !== oldDate) {
      data.eventDate = values.eventDate
        ? calendarDateToStorage(values.eventDate)
        : null;
      changed.push("eventDate");
    }
    if (
      values.departmentIds !== undefined &&
      JSON.stringify([...values.departmentIds].sort()) !==
        JSON.stringify(project.departments.map(({ id }) => id).sort())
    ) {
      data.departments = { set: values.departmentIds.map((id) => ({ id })) };
      changed.push("departmentIds");
    }
    if (!changed.length)
      return dto(
        transaction,
        current,
        project,
        await context(transaction, now),
      );
    await references(transaction, {
      ownerId: changed.includes("ownerId") ? values.ownerId : undefined,
      departmentIds: changed.includes("departmentIds")
        ? values.departmentIds
        : undefined,
    });
    data.searchText = normalizeForMatch(
      `${values.name ?? project.name} ${values.description !== undefined ? (values.description ?? "") : (project.description ?? "")}`.trim(),
    );
    data.updatedAt = now;
    const updated = await transaction.project.update({
      where: { id: project.id },
      data,
      include,
    });
    await audit(
      transaction,
      current,
      project.id,
      now,
      "PROJECT_UPDATED",
      changed.sort(),
    );
    return dto(transaction, current, updated, await context(transaction, now));
  });
}

export async function setProjectArchived(
  database: ProjectDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<ProjectDto> {
  const parsed = projectArchiveInputSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const now = projectInstant(clock);
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    const project = await record(transaction, id);
    if (!can(current, "project.archive", project))
      throw new ProjectError("FORBIDDEN");
    const status = parsed.data.archived ? "ARCHIVED" : "ACTIVE";
    if (project.status === status)
      return dto(
        transaction,
        current,
        project,
        await context(transaction, now),
      );
    const updated = await transaction.project.update({
      where: { id: project.id },
      data: { status, updatedAt: now },
      include,
    });
    await audit(
      transaction,
      current,
      project.id,
      now,
      parsed.data.archived ? "PROJECT_ARCHIVED" : "PROJECT_RESTORED",
    );
    return dto(transaction, current, updated, await context(transaction, now));
  });
}

export async function setProjectPinned(
  database: ProjectDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<ProjectDto> {
  const parsed = projectPinInputSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const now = projectInstant(clock);
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    if (!can(current, "project.pin")) throw new ProjectError("FORBIDDEN");
    const project = await record(transaction, id);
    const where = { userId: current.id, projectId: project.id };
    if (parsed.data.pinned)
      await transaction.projectPin.upsert({
        where: { userId_projectId: where },
        create: where,
        update: {},
      });
    else await transaction.projectPin.deleteMany({ where });
    return dto(transaction, current, project, await context(transaction, now));
  });
}

export async function deleteProject(
  database: ProjectDatabase,
  actor: Actor | null | undefined,
  id: string,
  clock: Clock,
): Promise<{ id: string }> {
  const now = projectInstant(clock);
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    const project = await record(transaction, id);
    if (!can(current, "project.delete", project))
      throw new ProjectError("FORBIDDEN");
    // Hidden work also blocks deletion. The response must never disclose its count.
    const deleted = await transaction.project.deleteMany({
      where: {
        id: project.id,
        tasks: { none: {} },
        recurrences: { none: {} },
        eventPlanSteps: { none: { taskId: null } },
      },
    });
    if (deleted.count !== 1) throw new ProjectError("CONFLICT");
    await audit(transaction, current, project.id, now, "PROJECT_DELETED");
    return { id: project.id };
  });
}

export async function listProjects(
  database: ProjectDatabase,
  actor: Actor | null | undefined,
  input: unknown,
  clock: Clock,
) {
  const parsed = projectListInputSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const now = projectInstant(clock);
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    const filter = parsed.data;
    const [projects, departments, owners, ctx] = await Promise.all([
      transaction.project.findMany({
        where: {
          ...(filter.mine ? { ownerId: current.id } : {}),
          ...(filter.type ? { type: filter.type } : {}),
          ...(filter.departmentId
            ? { departments: { some: { id: filter.departmentId } } }
            : {}),
        },
        include,
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      transaction.department.findMany({
        orderBy: [{ slug: "asc" }, { id: "asc" }],
      }),
      transaction.user.findMany({
        where: { active: true },
        select: personSelect,
        orderBy: [{ nameEn: "asc" }, { id: "asc" }],
      }),
      context(transaction, now),
    ]);
    const result = await Promise.all(
      projects.map((project) => dto(transaction, current, project, ctx)),
    );
    result.sort(
      (a, b) =>
        Number(a.status === "ARCHIVED") - Number(b.status === "ARCHIVED") ||
        Number(b.pinned) - Number(a.pinned) ||
        a.name.localeCompare(b.name, "en") ||
        a.id.localeCompare(b.id, "en"),
    );
    return { projects: result, departments, owners };
  });
}

export async function getProject(
  database: ProjectDatabase,
  actor: Actor | null | undefined,
  id: string,
  input: unknown,
  clock: Clock,
): Promise<ProjectDetailDto> {
  const parsed = projectTaskFiltersSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const now = projectInstant(clock);
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    const { project, tasks } = await readProjectDetail(
      transaction,
      current,
      id,
      parsed.data,
      now,
    );
    return { ...project, tasks: tasks.map(taskDto) };
  });
}

/** Read project data with a fresh actor inside the caller's project transaction. */
export async function readProjectDetail(
  transaction: Prisma.TransactionClient,
  current: Actor,
  id: string,
  filter: ProjectTaskFilters,
  now: Date,
): Promise<{ project: Omit<ProjectDetailDto, "tasks">; tasks: Task[] }> {
  const project = await record(transaction, id);
  const [tasks, ctx] = await Promise.all([
    transaction.task.findMany({
      where: taskScope(current, project.id),
      include: {
        owner: { select: personSelect },
        helpers: { select: { user: { select: personSelect } } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    context(transaction, now),
  ]);
  const people = new Map<string, ProjectPerson>([
    [project.owner.id, project.owner],
  ]);
  for (const task of tasks) {
    people.set(task.owner.id, task.owner);
    for (const helper of task.helpers) people.set(helper.user.id, helper.user);
  }
  const today = todayInBusinessTz(now),
    start = startOfWorkWeek(today),
    end = endOfWorkWeek(today);
  const filtered = tasks.filter((task) => {
    if (filter.ownerId && task.ownerId !== filter.ownerId) return false;
    if (filter.blocked && (!task.isBlocked || !openStatuses.has(task.status)))
      return false;
    if (filter.due) {
      if (!openStatuses.has(task.status) || !task.dueDate) return false;
      const date = calendarDateFromStorage(task.dueDate);
      if (
        filter.due === "OVERDUE" &&
        deadlineInstant(date, task.dueTime).getTime() >= now.getTime()
      )
        return false;
      if (filter.due === "WEEK" && (date < start || date > end)) return false;
      if (filter.due === "LATER" && date <= end) return false;
    }
    return true;
  });
  return {
    project: {
      ...(await dto(transaction, current, project, ctx, tasks)),
      people: [...people.values()].sort(
        (a, b) =>
          Number(b.id === project.ownerId) - Number(a.id === project.ownerId) ||
          a.nameEn.localeCompare(b.nameEn, "en") ||
          a.id.localeCompare(b.id, "en"),
      ),
    },
    tasks: filtered,
  };
}
