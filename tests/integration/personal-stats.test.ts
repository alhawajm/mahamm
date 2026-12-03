import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { personalStatsSchema } from "../../src/lib/personal-stats";
import { readPersonalStats } from "../../src/server/services/personal-stats";
import {
  before,
  clock,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("personal-stats");
const { database, fixtureTask } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("returns the minimal subject DTO and excludes private and pending work from another person's totals", async () => {
  await fixtureTask({ status: "DONE", completedAt: before });
  await fixtureTask({
    status: "DONE",
    completedAt: before,
    ownerId: actors.owner.id,
    creatorId: actors.owner.id,
    requesterId: actors.owner.id,
    isPrivate: true,
  });
  await fixtureTask({
    status: "DONE",
    completedAt: before,
    acceptance: "PENDING",
  });
  await database.user.update({
    where: { id: actors.owner.id },
    data: { nameAr: "سارة" },
  });

  const own = personalStatsSchema.parse(
    await readPersonalStats(database, actors.owner, actors.owner.id, clock),
  );
  expect(own.actorId).toBe(actors.owner.id);
  expect(own.subject).toEqual({
    id: actors.owner.id,
    nameEn: actors.owner.nameEn,
    nameAr: "سارة",
  });
  expect(own.updatedAt).toBe(clock.now().toISOString());
  expect(own.metrics.doneThisWeek).toBe(2);
  expect(own.metrics.doneThisMonth).toBe(2);
  expect(own.metrics.completedByWeek).toHaveLength(12);

  for (const viewer of [actors.manager, actors.executive, actors.admin]) {
    const peer = personalStatsSchema.parse(
      await readPersonalStats(database, viewer, actors.owner.id, clock),
    );
    expect(peer.actorId).toBe(viewer.id);
    expect(peer.subject).toEqual(own.subject);
    expect(peer.metrics.doneThisWeek).toBe(1);
    expect(peer.metrics.doneThisMonth).toBe(1);
  }
});

test("reloads roles and denies unauthorized lookups before disclosing subject availability", async () => {
  const unknown = `${actors.owner.id}-unlisted`;
  await expect(
    readPersonalStats(database, null, actors.owner.id, clock),
  ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  for (const userId of [actors.owner.id, unknown]) {
    await expect(
      readPersonalStats(database, actors.outsider, userId, clock),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  }

  await database.user.update({
    where: { id: actors.manager.id },
    data: { role: "MEMBER" },
  });
  await expect(
    readPersonalStats(database, actors.manager, actors.owner.id, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  const own = await readPersonalStats(
    database,
    actors.manager,
    actors.manager.id,
    clock,
  );
  expect(own.subject.id).toBe(actors.manager.id);
});

test("reports missing and inactive subjects alike to eligible management", async () => {
  await database.user.update({
    where: { id: actors.owner.id },
    data: { active: false },
  });
  for (const userId of [actors.owner.id, `${actors.owner.id}-unlisted`]) {
    await expect(
      readPersonalStats(database, actors.manager, userId, clock),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  }
  await expect(
    readPersonalStats(database, actors.owner, actors.owner.id, clock),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
});
