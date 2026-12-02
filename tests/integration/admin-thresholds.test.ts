import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import {
  getAdminThresholds,
  saveAdminThresholds,
} from "../../src/server/services/admin-thresholds";
import {
  clock,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("admin-thresholds");
const { database, withSetting } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("only a current active administrator can read and save rules", async () => {
  const snapshot = await getAdminThresholds(database, actors.admin);
  const update = { revision: snapshot.revision, values: snapshot.values };
  for (const actor of [actors.manager, actors.owner]) {
    await expect(getAdminThresholds(database, actor)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      saveAdminThresholds(database, actor, update, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  }
  await expect(getAdminThresholds(database, null)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await database.user.update({
    where: { id: actors.admin.id },
    data: { role: "MANAGER" },
  });
  await expect(
    saveAdminThresholds(database, actors.admin, update, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});

test("saves changed keys atomically and rejects a stale or invalid multi-field form", async () => {
  await withSetting("wip.softLimit", undefined, async () => {
    await withSetting("rollover.decisionThreshold", 3, async () => {
      const { revision, values } = await getAdminThresholds(
        database,
        actors.admin,
      );
      expect(values.wipLimit).toBe(3);
      await expect(
        saveAdminThresholds(
          database,
          actors.admin,
          { revision, values },
          clock,
        ),
      ).resolves.toMatchObject({ revision, values });
      expect(
        await database.setting.count({ where: { key: "wip.softLimit" } }),
      ).toBe(0);

      const save = (next: typeof values, expected = revision) =>
        saveAdminThresholds(
          database,
          actors.admin,
          { revision: expected, values: next },
          clock,
        );
      const updated = await save({ ...values, wipLimit: 4, rollover: 5 });
      expect(updated.revision).not.toBe(revision);
      expect(updated.values).toMatchObject({ wipLimit: 4, rollover: 5 });
      await expect(
        save({ ...values, wipLimit: 6, rollover: 2 }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(
        save(
          { ...updated.values, rollover: 2, undoSeconds: 1, deleteMinutes: 0 },
          updated.revision,
        ),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });
      await expect(getAdminThresholds(database, actors.admin)).resolves.toEqual(
        updated,
      );
      await expect(
        database.activity.findMany({
          where: { type: "RULE_THRESHOLDS_UPDATED", actorId: actors.admin.id },
          select: { createdAt: true, data: true },
        }),
      ).resolves.toEqual([
        {
          createdAt: instant,
          data: { keys: ["wip.softLimit", "rollover.decisionThreshold"] },
        },
      ]);
    });
  });
});
