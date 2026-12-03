import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import {
  eventTemplateFitsRequest,
  eventTemplateSaveSchema,
  standardEventTemplate,
  type EventTemplateInput,
} from "../../src/lib/event-templates";
import {
  createEventTemplate,
  getEventTemplateEditorEntry,
  listEventTemplates,
  materializeEventTemplate,
  readEventTemplate,
  updateEventTemplate,
} from "../../src/server/services/event-templates";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("event-templates");
const { database } = fixtures;
let actors: TaskActors;

const first = {
  title: "Confirm the venue",
  offsetDays: -24,
  checklist: ["Check capacity"],
};
const second = { title: "Brief the volunteers", offsetDays: -2, checklist: [] };
const input: EventTemplateInput = {
  nameEn: "Community event",
  nameAr: "فعالية مجتمعية",
  description: "Preparation for a community event",
  items: [first, second],
};

beforeAll(fixtures.connect);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(async () => {
  await database.template.deleteMany({
    where: { createdById: { startsWith: fixtures.prefix } },
  });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("ships one catalog preset and materializes its stable item IDs for an ordinary member", async () => {
  const id = standardEventTemplate.id;
  const catalog = await listEventTemplates(database, actors.owner);
  expect(catalog.actorId).toBe(actors.owner.id);
  expect(
    catalog.templates.filter((template) => template.id === id),
  ).toHaveLength(1);

  const rollback = new Error("Test transaction rollback");
  await expect(
    database.$transaction(
      async (transaction) => {
        // Exercise an empty catalog without altering existing seeded references.
        await transaction.template.deleteMany({ where: { id } });
        expect(await readEventTemplate(transaction, id)).toEqual(
          standardEventTemplate,
        );
        expect(
          await transaction.template.findUnique({ where: { id } }),
        ).toBeNull();
        const stored = await materializeEventTemplate(
          transaction,
          actors.owner,
          id,
          instant,
        );
        expect(stored).toEqual(standardEventTemplate);
        expect(
          await transaction.template.findUniqueOrThrow({ where: { id } }),
        ).toMatchObject({ createdById: actors.owner.id });
        expect(
          await materializeEventTemplate(
            transaction,
            actors.owner,
            id,
            instant,
          ),
        ).toEqual(stored);
        expect(await readEventTemplate(transaction, id)).toEqual(stored);
        throw rollback;
      },
      { timeout: 15_000 },
    ),
  ).rejects.toBe(rollback);
});

test("keeps surviving row IDs, protects existing task values, and rejects a stale save", async () => {
  const initial = await createEventTemplate(
    database,
    actors.manager,
    input,
    clock,
  );
  const { id, items } = initial.template;
  const [surviving, removed] = items;
  const work = await fixtures.fixtureTask({
    title: first.title,
    templateItemId: surviving.id,
  });
  const other = await fixtures.fixtureTask({
    title: second.title,
    templateItemId: removed.id,
  });
  const revision = initial.revision;
  const changed = {
    ...input,
    revision,
    items: [
      { ...surviving, offsetDays: -8, title: "Updated venue task" },
      second,
    ],
  };
  const saved = await updateEventTemplate(
    database,
    actors.manager,
    id,
    changed,
    clock,
  );
  expect(saved.revision).not.toBe(revision);
  expect(saved.template.items[0]).toEqual(changed.items[0]);
  expect(saved.template.items[1].id).not.toBe(removed.id);
  expect(await database.task.findUnique({ where: { id: work.id } })).toEqual(
    work,
  );
  expect(await database.task.findUnique({ where: { id: other.id } })).toEqual({
    ...other,
    templateItemId: null,
  });

  await expect(
    updateEventTemplate(database, actors.manager, id, changed, clock),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await expect(
    updateEventTemplate(
      database,
      actors.manager,
      id,
      {
        ...changed,
        revision: saved.revision,
        items: [{ ...first, id: "foreign-item" }],
      },
      clock,
    ),
  ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  expect(
    await getEventTemplateEditorEntry(database, actors.manager, id),
  ).toEqual(saved);
  const catalog = await listEventTemplates(database, actors.owner);
  expect(catalog.templates).toContainEqual(saved.template);
});

test("requires the current manager or admin role for every editor operation", async () => {
  const entry = await createEventTemplate(database, actors.admin, input, clock);
  const id = entry.template.id;
  for (const actor of [actors.owner, actors.executive]) {
    await expect(
      createEventTemplate(database, actor, input, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      getEventTemplateEditorEntry(database, actor, id),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  }
  await database.user.update({
    where: { id: actors.manager.id },
    data: { role: "MEMBER" },
  });
  await expect(
    updateEventTemplate(
      database,
      actors.manager,
      id,
      { ...input, revision: entry.revision },
      clock,
    ),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    getEventTemplateEditorEntry(database, actors.admin, id),
  ).resolves.toEqual(entry);
  expect(
    (await listEventTemplates(database, actors.manager)).templates,
  ).toContainEqual(entry.template);
});

test("rejects duplicate row IDs and offsets that fall outside the catalog's editable range", () => {
  for (const items of [
    [
      { ...first, id: "same" },
      { ...second, id: "same" },
    ],
    [{ ...first, offsetDays: 1.5 }],
    [{ ...first, offsetDays: -3651 }],
  ]) {
    expect(eventTemplateSaveSchema.safeParse({ ...input, items }).success).toBe(
      false,
    );
  }
  const large = {
    ...input,
    items: Array.from({ length: 30 }, () => ({
      ...first,
      checklist: Array.from({ length: 8 }, () => "أ".repeat(180)),
    })),
  };
  expect(JSON.stringify(large).length).toBeLessThan(64 * 1024);
  expect(eventTemplateFitsRequest(large)).toBe(false);
  expect(eventTemplateSaveSchema.safeParse(large).success).toBe(false);
});
