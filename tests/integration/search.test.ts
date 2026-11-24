import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { SEED_IDS, SEED_TASKS } from "../../prisma/seed-data";
import { normalizeForMatch } from "../../src/lib/capture/normalize";
import { searchResultSchema } from "../../src/lib/search";
import { getSearchResults } from "../../src/server/services/search";
import { taskFixtures, type TaskActors } from "../helpers/task-fixtures";

const fixtures = taskFixtures("search");
const { database, fixtureProject, fixtureTask } = fixtures;
let actors: TaskActors;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  actors = await fixtures.createActors();
});
afterEach(fixtures.cleanup);
afterAll(fixtures.dispose);

test("both Sara spellings find the profile and her accepted tasks through the owner alias", async () => {
  await database.user.update({
    where: { id: actors.owner.id },
    data: { nameEn: "Sara Queryfit", nameAr: "سارة" },
  });
  const title = "Print the unique registration pass";
  const shared = await fixtureTask({
    title,
    searchText: normalizeForMatch(title),
    updatedAt: new Date("2026-10-28T07:01:00Z"),
  });
  const pending = await fixtureTask({
    acceptance: "PENDING",
    title: "Pending approval",
    searchText: normalizeForMatch("Pending approval"),
  });
  for (const query of ["سارة", "ساره", "سَـارَة", "Sra"]) {
    const result = searchResultSchema.parse(
      await getSearchResults(database, actors.outsider, { query }),
    );
    expect(result.people).toContainEqual({
      id: actors.owner.id,
      nameEn: "Sara Queryfit",
      nameAr: "سارة",
    });
    expect(result.tasks).toContainEqual({
      id: shared.id,
      title,
      status: "TODO",
      blocked: false,
      project: null,
    });
    expect(result.tasks.some(({ id }) => id === pending.id)).toBe(false);
  }
});

test("does not let exact or fuzzy matching or elevated roles bypass private and pending scope", async () => {
  const title = "Indigofalcon briefing";
  const searchText = normalizeForMatch(title);
  const shared = await fixtureTask({ title, searchText });
  const privateTask = await fixtureTask({ title, searchText, isPrivate: true });
  const pending = await fixtureTask({
    title,
    searchText,
    acceptance: "PENDING",
  });
  const declined = await fixtureTask({
    title,
    searchText,
    acceptance: "DECLINED",
  });
  for (const query of ["Indigofalcon", "Indigofalcn"]) {
    for (const viewer of [
      actors.outsider,
      actors.manager,
      actors.executive,
      actors.admin,
    ]) {
      const result = await getSearchResults(database, viewer, { query });
      expect(result.tasks.map(({ id }) => id)).toContain(shared.id);
      expect(result.tasks.map(({ id }) => id)).not.toContain(privateTask.id);
      expect(
        result.tasks.some(({ id }) => id === pending.id || id === declined.id),
      ).toBe(false);
    }
    const owner = await getSearchResults(database, actors.owner, { query });
    expect(owner.tasks.map(({ id }) => id)).toContain(privateTask.id);
  }
}, 15_000);

test("SQL wildcard characters match literal text and fuzzy text finds an archived project", async () => {
  const marked = await fixtureTask({
    title: "Check percent 75%_ alpha",
    searchText: "check percent 75%_ alpha",
  });
  const other = await fixtureTask({
    title: "Check percent 75xq alpha",
    searchText: "check percent 75xq alpha",
  });
  const backslash = await fixtureTask({
    title: "Check A\\B",
    searchText: "check a\\b",
  });
  expect(
    (
      await getSearchResults(database, actors.outsider, { query: "75%_" })
    ).tasks.map(({ id }) => id),
  ).toEqual([marked.id]);
  expect(
    (
      await getSearchResults(database, actors.outsider, { query: "75xq" })
    ).tasks.map(({ id }) => id),
  ).toContain(other.id);
  expect(
    (
      await getSearchResults(database, actors.outsider, { query: "A\\B" })
    ).tasks.map(({ id }) => id),
  ).toEqual([backslash.id]);

  const project = await fixtureProject("ARCHIVED");
  const name = "Indigofalcon conference materials";
  await database.project.update({
    where: { id: project.id },
    data: { name, searchText: normalizeForMatch(name) },
  });
  const hits = await getSearchResults(database, actors.outsider, {
    query: "Indigofalcn",
  });
  expect(hits.projects).toContainEqual({
    id: project.id,
    name,
    status: "ARCHIVED",
  });
});

test("resolves recent IDs freshly and rejects a stale actor", async () => {
  const shared = await fixtureTask();
  const privateTask = await fixtureTask({ isPrivate: true });
  const pending = await fixtureTask({ acceptance: "PENDING" });
  const archived = await fixtureProject("ARCHIVED");
  await database.user.update({
    where: { id: actors.reviewer.id },
    data: { active: false },
  });
  const result = await getSearchResults(database, actors.outsider, {
    recent: [
      { kind: "task", id: privateTask.id },
      { kind: "task", id: pending.id },
      { kind: "task", id: shared.id },
      { kind: "project", id: archived.id },
      { kind: "person", id: actors.reviewer.id },
      { kind: "person", id: actors.owner.id },
    ],
  });
  expect(result.tasks.map(({ id }) => id)).toEqual([shared.id]);
  expect(result.projects.map(({ id }) => id)).toEqual([archived.id]);
  expect(result.people.map(({ id }) => id)).toEqual([actors.owner.id]);
  await database.user.update({
    where: { id: actors.outsider.id },
    data: { active: false },
  });
  await expect(
    getSearchResults(database, actors.outsider, { query: "anything" }),
  ).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(
    getSearchResults(database, null, { query: "" }),
  ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
});

test("fixture text uses the same normalization as live task writes", () => {
  const arabic = SEED_TASKS.find(({ id }) => id === SEED_IDS.tasks.review);
  expect(arabic).toBeDefined();
  if (!arabic) throw new Error("Missing Arabic search fixture.");
  const text = `${arabic.title} ${arabic.description ?? ""}`.trim();
  expect(arabic.searchText).toBe(normalizeForMatch(text));
  expect(arabic.searchText).not.toBe(text.toLowerCase());
});
