import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { standardEventTemplate } from "../../src/lib/event-templates";
import { calendarDateToStorage } from "../../src/lib/time";
import {
  assignEventPlanStep,
  createEventPlan,
  getEventPlan,
  previewEventPlan,
} from "../../src/server/services/event-plans";
import {
  deleteProject,
  updateProject,
} from "../../src/server/services/projects";
import { clock, taskFixtures, type TaskActors } from "../helpers/task-fixtures";

const fixtures = taskFixtures("event-plan");
const { database, prefix } = fixtures;
const eventDate = "2026-12-15";
const recipients = { startsWith: prefix };
const defaultId = standardEventTemplate.id;
let actors: TaskActors;

beforeAll(fixtures.connect);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  const receipts = await database.eventPlanReceipt.findMany({
    where: { actorId: recipients },
    select: { projectId: true },
  });
  const projectIds = receipts.map(({ projectId }) => projectId);
  const batches = await database.eventRequestBatch.findMany({
    where: { tasks: { some: { projectId: { in: projectIds } } } },
    select: { id: true },
  });
  await database.eventPlanReceipt.deleteMany({
    where: { actorId: recipients },
  });
  await database.notification.deleteMany({ where: { userId: recipients } });
  await database.task.deleteMany({ where: { projectId: { in: projectIds } } });
  await database.project.deleteMany({ where: { id: { in: projectIds } } });
  await database.eventRequestBatch.deleteMany({
    where: { id: { in: batches.map(({ id }) => id) } },
  });
  await database.template.deleteMany({ where: { createdById: recipients } });
  await database.holiday.deleteMany({ where: { nameEn: prefix } });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

async function application(templateId = defaultId) {
  const preview = await previewEventPlan(
    database,
    actors.owner,
    templateId,
    eventDate,
  );
  return {
    preview,
    input: {
      project: { name: `${prefix} Gala`, type: "EVENT", eventDate },
      templateId,
      revision: preview.revision,
      submissionId: randomUUID(),
      owners: [] as { itemId: string; ownerId: string }[],
    },
  };
}

test("replays concurrent application and creates batches, accepted work and unassigned steps once", async () => {
  const { preview, input } = await application();
  expect(preview.items[0].dueDate).toBe("2026-10-20");
  expect(
    preview.items.find(({ offsetDays }) => offsetDays === 3)?.dueDate,
  ).toBe("2026-12-17");
  input.owners = [
    { itemId: preview.items[0].id, ownerId: actors.reviewer.id },
    { itemId: preview.items[1].id, ownerId: actors.reviewer.id },
    { itemId: preview.items[2].id, ownerId: actors.owner.id },
    { itemId: preview.items[3].id, ownerId: actors.requester.id },
  ];
  const [first, second] = await Promise.all([
    createEventPlan(database, actors.owner, input, clock),
    createEventPlan(
      database,
      actors.owner,
      { ...input, owners: [...input.owners].reverse() },
      clock,
    ),
  ]);
  expect(second.project.id).toBe(first.project.id);
  expect(first).toMatchObject({
    requested: 3,
    unassigned: preview.items.length - input.owners.length,
    project: { eventDate, type: "EVENT", metrics: { total: 1, open: 1 } },
  });
  const tasks = await database.task.findMany({
    where: { projectId: first.project.id },
    select: {
      id: true,
      acceptance: true,
      templateItemId: true,
      eventRequestBatchId: true,
    },
  });
  expect(tasks).toHaveLength(4);
  expect(
    tasks.filter(({ acceptance }) => acceptance === "ACCEPTED"),
  ).toHaveLength(1);
  expect(new Set(tasks.map(({ templateItemId }) => templateItemId))).toEqual(
    new Set(input.owners.map(({ itemId }) => itemId)),
  );
  const notices = await database.notification.findMany({
    where: { userId: recipients, type: "EVENT_REQUEST_BATCH" },
    select: {
      userId: true,
      eventRequestBatchId: true,
      data: true,
      taskId: true,
    },
  });
  expect(notices.map(({ userId }) => userId).sort()).toEqual(
    [actors.reviewer.id, actors.requester.id].sort(),
  );
  for (const { eventRequestBatchId, taskId } of notices) {
    expect(eventRequestBatchId).toBeTruthy();
    expect(taskId).toBeNull();
    expect(
      tasks.some((task) => task.eventRequestBatchId === eventRequestBatchId),
    ).toBe(true);
  }
  expect(
    await database.eventPlanReceipt.count({
      where: { actorId: actors.owner.id },
    }),
  ).toBe(1);
  await expect(
    createEventPlan(
      database,
      actors.owner,
      {
        ...input,
        project: { ...input.project, name: "Changed request" },
      },
      clock,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });

  const initial = await getEventPlan(database, actors.owner, first.project.id);
  expect(initial).toMatchObject({ actorId: actors.owner.id, canAssign: true });
  expect(initial.items).toHaveLength(first.unassigned);
  expect(initial.items[0]).toMatchObject({
    title: preview.items[4].title,
    dueDate: preview.items[4].dueDate,
  });
});

test("allows authorized assignment and preserves open steps through a project type or date change", async () => {
  const template = await database.template.create({
    data: {
      nameEn: "Workshop plan",
      nameAr: "خطة الورشة",
      createdById: actors.manager.id,
      items: {
        create: [
          {
            title: "Prepare the room",
            offsetDays: -7,
            checklist: ["Book the room", "Check the projector"],
            sortKey: "a001",
          },
          {
            title: "Share the materials",
            offsetDays: 0,
            sortKey: "a002",
          },
        ],
      },
    },
    include: { items: { orderBy: { sortKey: "asc" } } },
  });
  const { input } = await application(template.id);
  const { project } = await createEventPlan(
    database,
    actors.owner,
    input,
    clock,
  );
  const before = await getEventPlan(database, actors.outsider, project.id);
  const { id: stepId, dueDate } = before.items[0];
  expect(before.canAssign).toBe(false);
  const assignment = { stepId, ownerId: actors.owner.id };
  await expect(
    assignEventPlanStep(
      database,
      actors.outsider,
      project.id,
      assignment,
      clock,
    ),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    deleteProject(database, actors.owner, project.id, clock),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await database.templateItem.delete({ where: { id: template.items[0].id } });
  await updateProject(
    database,
    actors.owner,
    project.id,
    {
      type: "STANDARD",
      eventDate: null,
    },
    clock,
  );
  expect(
    (await getEventPlan(database, actors.owner, project.id)).items,
  ).toEqual(before.items);

  const saved = await assignEventPlanStep(
    database,
    actors.owner,
    project.id,
    assignment,
    clock,
  );
  expect(saved.acceptance).toBe("ACCEPTED");
  await expect(
    assignEventPlanStep(database, actors.owner, project.id, assignment, clock),
  ).resolves.toEqual(saved);
  await expect(
    assignEventPlanStep(
      database,
      actors.owner,
      project.id,
      {
        stepId,
        ownerId: actors.outsider.id,
      },
      clock,
    ),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  expect(
    (await getEventPlan(database, actors.owner, project.id)).items,
  ).toEqual(before.items.slice(1));
  expect(
    await database.task.findUnique({
      where: { id: saved.taskId },
      include: { checklist: { orderBy: { sortKey: "asc" } } },
    }),
  ).toMatchObject({
    title: "Prepare the room",
    dueDate: calendarDateToStorage(dueDate),
    ownerId: actors.owner.id,
    templateItemId: null,
    checklist: [
      { text: "Book the room", done: false },
      { text: "Check the projector", done: false },
    ],
  });
});

test("requires a fresh preview after a holiday change and rolls back if a batch notice fails", async () => {
  const { input, preview } = await application();
  input.owners = [{ itemId: preview.items[0].id, ownerId: actors.reviewer.id }];
  await database.holiday.create({
    data: {
      date: calendarDateToStorage("2026-10-20"),
      nameEn: prefix,
      nameAr: prefix,
    },
  });
  await expect(
    createEventPlan(database, actors.owner, input, clock),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  const updated = await previewEventPlan(
    database,
    actors.owner,
    input.templateId,
    eventDate,
  );
  expect(updated.items[0].dueDate).toBe("2026-10-19");
  const fault = fixtures.wrappedTransactions(
    (transaction) =>
      new Proxy(transaction, {
        get(target, field, receiver) {
          if (field === "notification") {
            return new Proxy(target.notification, {
              get(delegate, operation, delegateReceiver) {
                if (operation === "createMany") {
                  return (args: Prisma.NotificationCreateManyArgs) => {
                    const rows = Array.isArray(args.data)
                      ? args.data
                      : [args.data];
                    if (rows.some(({ type }) => type === "EVENT_REQUEST_BATCH"))
                      throw new Error("Synthetic notice failure");
                    return delegate.createMany(args);
                  };
                }
                return Reflect.get(delegate, operation, delegateReceiver);
              },
            });
          }
          return Reflect.get(target, field, receiver);
        },
      }),
  );
  const current = { ...input, revision: updated.revision };
  await expect(
    createEventPlan(fault, actors.owner, current, clock),
  ).rejects.toMatchObject({ code: "UNAVAILABLE" });
  expect(
    await database.eventPlanReceipt.count({
      where: { actorId: actors.owner.id },
    }),
  ).toBe(0);
  expect(
    await database.project.count({ where: { ownerId: actors.owner.id } }),
  ).toBe(0);
  expect(
    await database.task.count({ where: { creatorId: actors.owner.id } }),
  ).toBe(0);
  await expect(
    createEventPlan(database, actors.owner, current, clock),
  ).resolves.toMatchObject({ requested: 1 });
});
