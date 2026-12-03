import { createHash } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import {
  eventTemplateSchema,
  standardEventTemplate,
  type EventTemplate,
  type EventTemplateInput,
  type EventTemplatePatch,
} from "../../lib/event-templates";
import { can, type Actor } from "../auth/permissions";
import {
  ProjectError,
  projectActor,
  projectId,
  projectInstant,
  projectTransaction,
  type ProjectDatabase,
} from "./project-transaction";

const selection = {
  id: true,
  nameEn: true,
  nameAr: true,
  description: true,
  items: {
    orderBy: [{ sortKey: "asc" }, { id: "asc" }],
    select: { id: true, title: true, offsetDays: true, checklist: true },
  },
} satisfies Prisma.TemplateSelect;

function templateRow(transaction: Prisma.TransactionClient, id: string) {
  return transaction.template.findUnique({ where: { id }, select: selection });
}

export async function readEventTemplate(
  transaction: Prisma.TransactionClient,
  id: string,
): Promise<EventTemplate> {
  const record = await templateRow(transaction, projectId(id));
  if (record) return eventTemplateSchema.parse(record);
  if (id === standardEventTemplate.id) return standardEventTemplate;
  throw new ProjectError("NOT_FOUND");
}

function itemValues(
  { title, offsetDays, checklist }: EventTemplateInput["items"][number],
  index: number,
) {
  return {
    title,
    offsetDays,
    checklist,
    sortKey: `a${String(index).padStart(3, "0")}`,
  };
}

/** Store the shipped preset only when an authorized operation needs real rows. */
export async function materializeEventTemplate(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  id: string,
  now: Date,
): Promise<EventTemplate> {
  if (!can(actor, "project.create")) throw new ProjectError("FORBIDDEN");
  if (id !== standardEventTemplate.id)
    return readEventTemplate(transaction, id);

  const record = await templateRow(transaction, id);
  if (record) return eventTemplateSchema.parse(record);
  const { items, ...preset } = standardEventTemplate;
  const result = await transaction.template.createMany({
    data: [{ ...preset, createdById: actor.id, createdAt: now }],
    skipDuplicates: true,
  });
  if (!result.count) return readEventTemplate(transaction, id);
  await transaction.templateItem.createMany({
    data: items.map((item, index) => ({
      id: item.id,
      templateId: id,
      ...itemValues(item, index),
    })),
  });
  return standardEventTemplate;
}

async function templates(transaction: Prisma.TransactionClient) {
  const rows = await transaction.template.findMany({
    select: selection,
    orderBy: [{ nameEn: "asc" }, { id: "asc" }],
  });
  const standard = rows.find(({ id }) => id === standardEventTemplate.id);
  return [
    standard ? eventTemplateSchema.parse(standard) : standardEventTemplate,
    ...rows
      .filter(({ id }) => id !== standardEventTemplate.id)
      .map((row) => eventTemplateSchema.parse(row)),
  ];
}

export function getEventTemplateRevision(template: EventTemplate) {
  return createHash("sha256")
    .update(JSON.stringify(eventTemplateSchema.parse(template)))
    .digest("hex");
}

function editorEntry(template: EventTemplate) {
  return { template, revision: getEventTemplateRevision(template) };
}

async function editorActor(
  transaction: Prisma.TransactionClient,
  actor: Actor | null,
) {
  const current = await projectActor(transaction, actor);
  if (!can(current, "template.edit")) throw new ProjectError("FORBIDDEN");
  return current;
}

export function listEventTemplates(
  database: ProjectDatabase,
  actor: Actor | null,
) {
  return projectTransaction(database, async (transaction) => {
    const current = await projectActor(transaction, actor);
    if (!can(current, "project.create")) throw new ProjectError("FORBIDDEN");
    return { actorId: current.id, templates: await templates(transaction) };
  });
}

export function listEventTemplateEditorEntries(
  database: ProjectDatabase,
  actor: Actor | null,
) {
  return projectTransaction(database, async (transaction) => {
    await editorActor(transaction, actor);
    return (await templates(transaction)).map(editorEntry);
  });
}

export function getEventTemplateEditorEntry(
  database: ProjectDatabase,
  actor: Actor | null,
  id: string,
) {
  return projectTransaction(database, async (transaction) => {
    const current = await editorActor(transaction, actor);
    return {
      actorId: current.id,
      ...editorEntry(await readEventTemplate(transaction, id)),
    };
  });
}

export function createEventTemplate(
  database: ProjectDatabase,
  actor: Actor | null,
  input: EventTemplateInput,
  clock: Clock,
) {
  return projectTransaction(database, async (transaction) => {
    const current = await editorActor(transaction, actor);
    const { items, ...details } = input;
    if (items.some(({ id }) => id !== undefined))
      throw new ProjectError("INVALID_INPUT");
    const row = await transaction.template.create({
      data: {
        ...details,
        createdById: current.id,
        createdAt: projectInstant(clock),
        items: { create: items.map(itemValues) },
      },
      select: selection,
    });
    return {
      actorId: current.id,
      ...editorEntry(eventTemplateSchema.parse(row)),
    };
  });
}

export function updateEventTemplate(
  database: ProjectDatabase,
  actor: Actor | null,
  id: string,
  input: EventTemplatePatch,
  clock: Clock,
) {
  return projectTransaction(database, async (transaction) => {
    const current = await editorActor(transaction, actor);
    const active = await readEventTemplate(transaction, id);
    const { revision, items, ...details } = input;
    if (revision !== getEventTemplateRevision(active))
      throw new ProjectError("CONFLICT");

    const existingIds = new Set(active.items.map(({ id }) => id));
    const survivingIds = items.flatMap(({ id }) =>
      id === undefined ? [] : [id],
    );
    if (survivingIds.some((id) => !existingIds.has(id)))
      throw new ProjectError("INVALID_INPUT");
    const removedIds = [...existingIds].filter(
      (id) => !survivingIds.includes(id),
    );

    await materializeEventTemplate(
      transaction,
      current,
      id,
      projectInstant(clock),
    );
    const row = await transaction.template.update({
      where: { id },
      data: {
        ...details,
        items: {
          deleteMany: { id: { in: removedIds } },
          update: items.flatMap((item, index) =>
            item.id === undefined
              ? []
              : [{ where: { id: item.id }, data: itemValues(item, index) }],
          ),
          create: items.flatMap((item, index) =>
            item.id === undefined ? [itemValues(item, index)] : [],
          ),
        },
      },
      select: selection,
    });
    return {
      actorId: current.id,
      ...editorEntry(eventTemplateSchema.parse(row)),
    };
  });
}
