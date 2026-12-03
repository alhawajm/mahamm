import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import { normalizeForMatch } from "../../lib/capture/normalize";
import type { Clock } from "../../lib/clock";
import {
  eventPlanAssignmentSchema,
  eventPlanCreateInputSchema,
  eventStepDueDate,
  type EventPlan,
  type EventPlanCreateResult,
  type EventPlanPreview,
} from "../../lib/event-plan";
import type { EventTemplate } from "../../lib/event-templates";
import { taskDateSchema } from "../../lib/tasks";
import { calendarDateFromStorage, calendarDateToStorage } from "../../lib/time";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import { notifyEventRequestBatch } from "../notify";
import { materializeEventTemplate, readEventTemplate } from "./event-templates";
import {
  ProjectError,
  projectActor,
  projectId,
  projectInstant,
  projectTransaction,
  type ProjectDatabase,
} from "./project-transaction";
import { insertProject, readProjectSummary } from "./projects";

function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function scheduledSteps(
  transaction: Prisma.TransactionClient,
  template: EventTemplate,
  date: string,
) {
  const dates = await transaction.holiday.findMany({ select: { date: true } });
  const holidays = new Set(
    dates.map(({ date }) => calendarDateFromStorage(date)),
  );
  try {
    const items = template.items.map(
      ({ id, title, offsetDays, checklist }) => ({
        id,
        title,
        offsetDays,
        checklist,
        dueDate: eventStepDueDate(date, offsetDays, holidays),
      }),
    );
    return {
      items,
      revision: fingerprint([template.id, date, items]),
    };
  } catch (error) {
    if (error instanceof RangeError) throw new ProjectError("INVALID_INPUT");
    throw error;
  }
}

export function previewEventPlan(
  database: ProjectDatabase,
  actor: Actor | null,
  templateId: string,
  date: string,
): Promise<EventPlanPreview> {
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    if (!can(current, "project.create")) throw new ProjectError("FORBIDDEN");
    if (!taskDateSchema.safeParse(date).success)
      throw new ProjectError("INVALID_INPUT");
    const template = await readEventTemplate(transaction, templateId);
    const { items, revision } = await scheduledSteps(
      transaction,
      template,
      date,
    );
    return {
      actorId: current.id,
      templateId: template.id,
      date,
      revision,
      items: items.map(({ id, title, offsetDays, dueDate }) => ({
        id,
        title,
        offsetDays,
        dueDate,
      })),
    };
  });
}

type AssignedStep = {
  title: string;
  dueDate: Date;
  templateItemId: string | null;
  checklist: string[];
  ownerId: string;
};

async function insertAssignedSteps(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  project: string,
  steps: AssignedStep[],
  now: Date,
) {
  if (steps.length === 0) return [];
  if (!can(actor, "task.create")) throw new ProjectError("FORBIDDEN");
  const owners = [...new Set(steps.map(({ ownerId }) => ownerId))];
  if (
    (await transaction.user.count({
      where: { id: { in: owners }, active: true },
    })) !== owners.length
  )
    throw new ProjectError("INVALID_INPUT");

  const batches = new Map<string, string>();
  for (const ownerId of owners) {
    if (ownerId === actor.id) continue;
    const batch = await transaction.eventRequestBatch.create({
      data: {},
      select: { id: true },
    });
    batches.set(ownerId, batch.id);
  }
  const items = steps.map(({ checklist, ...step }) => ({
    checklist,
    task: {
      ...step,
      id: randomUUID(),
      creatorId: actor.id,
      requesterId: actor.id,
      projectId: project,
      acceptance:
        step.ownerId === actor.id
          ? ("ACCEPTED" as const)
          : ("PENDING" as const),
      searchText: normalizeForMatch(step.title),
      eventRequestBatchId: batches.get(step.ownerId) ?? null,
      createdAt: now,
      updatedAt: now,
      lastActivityAt: now,
    },
  }));
  const tasks = items.map(({ task }) => task);
  await transaction.task.createMany({ data: tasks });
  const checklist = items.flatMap(({ task, checklist }) =>
    checklist.map((text, index) => ({
      taskId: task.id,
      text,
      sortKey: `a0${String(index).padStart(10, "0")}V`,
    })),
  );
  if (checklist.length > 0)
    await transaction.checklistItem.createMany({ data: checklist });
  await transaction.activity.createMany({
    data: tasks.map(({ id }) => ({
      taskId: id,
      projectId: project,
      actorId: actor.id,
      type: "CREATED",
      data: {},
      createdAt: now,
    })),
  });
  for (const [userId, batchId] of batches)
    await notifyEventRequestBatch(transaction, actor, { batchId, userId }, now);
  return tasks.map(({ id, acceptance }) => ({ taskId: id, acceptance }));
}

export function createEventPlan(
  database: ProjectDatabase,
  actor: Actor | null,
  input: unknown,
  clock: Clock,
): Promise<EventPlanCreateResult> {
  const parsed = eventPlanCreateInputSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const values = parsed.data;
  const now = projectInstant(clock);
  const requestHash = fingerprint({
    ...values,
    owners: [...values.owners].sort((first, second) =>
      first.itemId.localeCompare(second.itemId),
    ),
  });
  const newProjectId = randomUUID();
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    if (!can(current, "project.create")) throw new ProjectError("FORBIDDEN");
    const key = { actorId: current.id, id: values.submissionId };
    async function readReceipt() {
      const receipt = await transaction.eventPlanReceipt.findUnique({
        where: { actorId_id: key },
      });
      if (!receipt) return null;
      if (receipt.requestHash !== requestHash)
        throw new ProjectError("CONFLICT");
      return {
        project: await readProjectSummary(
          transaction,
          current,
          receipt.projectId,
          now,
        ),
        requested: receipt.requested,
        unassigned: receipt.unassigned,
      };
    }
    const previous = await readReceipt();
    if (previous) return previous;

    const template = await readEventTemplate(transaction, values.templateId);
    const scheduled = await scheduledSteps(
      transaction,
      template,
      values.project.eventDate,
    );
    if (scheduled.revision !== values.revision)
      throw new ProjectError("CONFLICT");
    const templateItemIds = new Set(scheduled.items.map(({ id }) => id));
    if (values.owners.some(({ itemId }) => !templateItemIds.has(itemId)))
      throw new ProjectError("INVALID_INPUT");
    const requested = values.owners.filter(
      ({ ownerId }) => ownerId !== current.id,
    ).length;
    const unassigned = scheduled.items.length - values.owners.length;
    const claim = await transaction.eventPlanReceipt.createMany({
      data: {
        ...key,
        projectId: newProjectId,
        requestHash,
        requested,
        unassigned,
        createdAt: now,
      },
      skipDuplicates: true,
    });
    if (!claim.count) {
      const winner = await readReceipt();
      if (!winner) throw new ProjectError("CONFLICT");
      return winner;
    }

    await materializeEventTemplate(transaction, current, template.id, now);
    const project = await insertProject(
      transaction,
      current,
      values.project,
      now,
      newProjectId,
    );
    const owners = new Map(
      values.owners.map(({ itemId, ownerId }) => [itemId, ownerId]),
    );
    const drafts: Prisma.EventPlanStepCreateManyInput[] = [];
    const assigned: AssignedStep[] = [];
    for (const [sortOrder, item] of scheduled.items.entries()) {
      const step = {
        title: item.title,
        templateItemId: item.id,
        checklist: item.checklist,
        dueDate: calendarDateToStorage(item.dueDate),
      };
      const ownerId = owners.get(item.id);
      if (ownerId) assigned.push({ ...step, ownerId });
      else drafts.push({ ...step, sortOrder, projectId: project.id });
    }
    if (drafts.length)
      await transaction.eventPlanStep.createMany({ data: drafts });
    await insertAssignedSteps(transaction, current, project.id, assigned, now);
    return {
      project: await readProjectSummary(transaction, current, project, now),
      requested,
      unassigned,
    };
  });
}

async function projectForPlan(
  transaction: Prisma.TransactionClient,
  id: string,
) {
  const project = await transaction.project.findUnique({
    where: { id: projectId(id) },
    select: { id: true, status: true, ownerId: true },
  });
  if (!project) throw new ProjectError("NOT_FOUND");
  return project;
}

export function getEventPlan(
  database: ProjectDatabase,
  actor: Actor | null,
  id: string,
): Promise<EventPlan> {
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    const project = await projectForPlan(transaction, id);
    const rows = await transaction.eventPlanStep.findMany({
      where: { projectId: project.id, taskId: null },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      select: { id: true, title: true, dueDate: true },
    });
    return {
      actorId: current.id,
      canAssign:
        project.status === "ACTIVE" && can(current, "project.edit", project),
      items: rows.map(({ id, title, dueDate }) => ({
        id,
        title,
        dueDate: calendarDateFromStorage(dueDate),
      })),
    };
  });
}

export function assignEventPlanStep(
  database: ProjectDatabase,
  actor: Actor | null,
  id: string,
  input: unknown,
  clock: Clock,
) {
  const parsed = eventPlanAssignmentSchema.safeParse(input);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  const { stepId, ownerId } = parsed.data;
  const now = projectInstant(clock);
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    const project = await projectForPlan(transaction, id);
    if (!can(current, "project.edit", project))
      throw new ProjectError("FORBIDDEN");
    const step = await transaction.eventPlanStep.findFirst({
      where: { id: stepId, projectId: project.id },
    });
    if (!step) throw new ProjectError("NOT_FOUND");
    if (step.taskId) {
      if (step.assignedOwnerId !== ownerId) throw new ProjectError("CONFLICT");
      const task = await transaction.task.findFirst({
        where: { AND: [visibleTasksWhere(current), { id: step.taskId }] },
        select: { id: true, acceptance: true },
      });
      if (!task) throw new ProjectError("NOT_FOUND");
      return { taskId: task.id, acceptance: task.acceptance };
    }
    if (project.status !== "ACTIVE") throw new ProjectError("CONFLICT");
    const checklist = z.array(z.string()).parse(step.checklist);
    const [created] = await insertAssignedSteps(
      transaction,
      current,
      project.id,
      [
        {
          title: step.title,
          dueDate: step.dueDate,
          templateItemId: step.templateItemId,
          checklist,
          ownerId,
        },
      ],
      now,
    );
    const changed = await transaction.eventPlanStep.updateMany({
      where: { id: step.id, taskId: null },
      data: { assignedOwnerId: ownerId, taskId: created.taskId },
    });
    if (!changed.count) throw new ProjectError("CONFLICT");
    return created;
  });
}
