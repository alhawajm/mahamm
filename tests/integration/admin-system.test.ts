import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import { version } from "../../package.json";
import { adminSystemSchema } from "../../src/lib/admin-system";
import { getAdminSystem } from "../../src/server/services/admin-system";
import {
  before,
  instant,
  taskFixtures,
  type TaskActors,
} from "../helpers/task-fixtures";

const fixtures = taskFixtures("system");
const { database } = fixtures;
let actors: TaskActors;
let prefix: string;

beforeAll(fixtures.connect, 30_000);
beforeEach(async () => {
  prefix = `admin-system-${randomUUID()}`;
  actors = await fixtures.createActors();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await database.jobRun.deleteMany({ where: { id: { startsWith: prefix } } });
  await fixtures.cleanup();
});
afterAll(fixtures.dispose);

test("shows a bounded status history with no run keys, private diagnostics, or device records", async () => {
  const revision = "d".repeat(40);
  vi.stubEnv("RAILWAY_GIT_COMMIT_SHA", revision);
  await database.jobRun.createMany({
    data: [
      { name: "heartbeat", ok: true, finishedAt: instant, startedAt: instant },
      { name: "inbox", ok: true, finishedAt: instant, startedAt: before },
      { name: "review", ok: false, finishedAt: instant, startedAt: instant },
      { name: "recurrence", ok: null, finishedAt: null, startedAt: instant },
      {
        name: "weeklySummary",
        ok: true,
        finishedAt: instant,
        startedAt: instant,
      },
      { name: "pushTest", ok: true, finishedAt: instant, startedAt: instant },
    ].map(({ name, ...run }) => ({
      ...run,
      id: `${prefix}-${name}`,
      job: name,
      runKey: `private-user-run-key:${prefix}:${name}`,
      details: { error: "private diagnostic must stay on the server" },
    })),
  });

  const system = adminSystemSchema.parse(
    await getAdminSystem(database, actors.admin),
  );
  expect(system).toMatchObject({ version, revision, database: "ok" });
  expect(system.runs.length).toBeLessThanOrEqual(50);
  expect(system.runs[0]).toMatchObject({
    job: "heartbeat",
    status: "succeeded",
  });
  const reports = system.runs.filter(({ id }) => id.startsWith(prefix));
  expect(reports).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ job: "inbox", status: "succeeded" }),
      expect.objectContaining({ job: "review", status: "failed" }),
      expect.objectContaining({ job: "weeklySummary", status: "succeeded" }),
      expect.objectContaining({
        job: "recurrence",
        status: "running",
        finishedAt: null,
      }),
    ]),
  );
  expect(reports.some(({ job }) => String(job) === "pushTest")).toBe(false);
  expect(JSON.stringify(system)).not.toMatch(
    /private-user-run-key|private diagnostic/u,
  );
  const legacy = await getAdminSystem(database, actors.admin, false);
  expect(legacy.runs.some(({ job }) => job === "weeklySummary")).toBe(false);
});

test("rejects signed-out and demoted actors and ignores malformed deployment metadata", async () => {
  vi.stubEnv("RAILWAY_GIT_COMMIT_SHA", "unexpected");
  await expect(getAdminSystem(database, actors.admin)).resolves.toMatchObject({
    revision: null,
  });
  await expect(getAdminSystem(database, null)).rejects.toMatchObject({
    code: "UNAUTHENTICATED",
  });
  await expect(getAdminSystem(database, actors.manager)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await database.user.update({
    where: { id: actors.admin.id },
    data: { role: "MEMBER" },
  });
  await expect(getAdminSystem(database, actors.admin)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
});
