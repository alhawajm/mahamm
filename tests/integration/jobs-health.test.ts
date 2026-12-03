import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { fixedClock } from "../../src/lib/clock";
import { tick } from "../../src/server/jobs/tick";
import { getHealth } from "../../src/server/services/health";
import { createHealthDatabase } from "../../src/server/health-database";

vi.mock("server-only", () => ({}));

function requireTestDatabase(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (!value)
    throw new Error("Scheduler integration tests require TEST_DATABASE_URL.");
  try {
    const parsed = new URL(value);
    if (
      !["postgres:", "postgresql:"].includes(parsed.protocol) ||
      !decodeURIComponent(parsed.pathname.slice(1)).endsWith("_test")
    )
      throw new Error();
  } catch {
    throw new Error(
      "Scheduler tests require an isolated PostgreSQL _test database.",
    );
  }
  return value;
}
const connectionString = requireTestDatabase();
const healthDatabase = createHealthDatabase(connectionString);
const database = new PrismaClient({
  adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5000 }),
  log: [],
  errorFormat: "minimal",
});
const instant = new Date("2026-10-28T07:00:00.000Z");
const clock = fixedClock(instant);
const runKey = "heartbeat:2026-10-28T07:00:00.000Z";
const nextKey = "heartbeat:2026-10-28T07:05:00.000Z";
const fixtureKeys = [runKey, nextKey];
const cliDate = "2026-10-31";
const cliRunKey = `heartbeat:${cliDate}T07:00:00.000Z`;
const cliRecurrenceKey = `recur:${cliDate}`;
const cwd = mkdtempSync(join(tmpdir(), "mahamm-jobs-cli-integration-"));
const loader = pathToFileURL(
  createRequire(import.meta.url).resolve("tsx"),
).href;
const script = fileURLToPath(
  new URL("../../tools/jobs-tick.mjs", import.meta.url),
);

beforeAll(async () => {
  await database.$queryRaw`SELECT 1`;
}, 30_000);
afterAll(async () => {
  await healthDatabase.close();
  await database.$disconnect();
  rmdirSync(cwd);
});

async function isolatedJobRuns(keys: string[], work: () => Promise<void>) {
  // Concurrent independent clients must commit to exercise the actual unique key.
  // Refuse pre-existing rows; cleanup matches only the exact fixture keys.
  if (await database.jobRun.count({ where: { runKey: { in: keys } } }))
    throw new Error(
      "Scheduler fixture keys already exist; refusing to overwrite them.",
    );
  try {
    await work();
  } finally {
    await database.jobRun.deleteMany({
      where: { runKey: { in: keys } },
    });
  }
}

describe("real PostgreSQL scheduler and health", () => {
  test("reports readiness through a real read-only database probe", async () => {
    expect(await getHealth(healthDatabase)).toEqual({ status: "ok" });
  });
  test("overlapping ticks create exactly one successful heartbeat and preserve it on retry", async () => {
    await isolatedJobRuns(fixtureKeys, async () => {
      const results = await Promise.all(
        Array.from({ length: 8 }, () => tick(database, clock)),
      );
      expect(results.filter((result) => result.recorded)).toHaveLength(1);
      expect(results.every((result) => result.runKey === runKey)).toBe(true);
      const original = await database.jobRun.findUniqueOrThrow({
        where: { runKey },
      });
      expect(original).toMatchObject({
        job: "heartbeat",
        startedAt: instant,
        finishedAt: instant,
        ok: true,
        details: null,
      });
      const retry = fixedClock(new Date("2026-10-28T07:04:59.999Z"));
      expect(await tick(database, retry)).toEqual({
        job: "heartbeat",
        runKey,
        recorded: false,
      });
      expect(
        await database.jobRun.findUniqueOrThrow({ where: { runKey } }),
      ).toEqual(original);
      expect(
        await tick(database, fixedClock(new Date("2026-10-28T07:05:00.000Z"))),
      ).toEqual({ job: "heartbeat", runKey: nextKey, recorded: true });
      expect(
        await database.jobRun.count({ where: { runKey: { in: fixtureKeys } } }),
      ).toBe(2);
    });
  });
  test("the executable CLI commits once, reports a duplicate, and exits both times", async () => {
    // The CLI test uses a weekend, outside the working-day browser fixtures.
    await isolatedJobRuns([cliRunKey, cliRecurrenceKey], async () => {
      const notices = await database.notification.count();
      for (const recorded of [true, false]) {
        const result = spawnSync(
          process.execPath,
          ["--import", loader, script, `--now=${cliDate}T10:00:00+03:00`],
          {
            cwd,
            encoding: "utf8",
            timeout: 20_000,
            env: {
              PATH: process.env.PATH,
              SystemRoot: process.env.SystemRoot,
              TEMP: process.env.TEMP,
              TMP: process.env.TMP,
              NODE_ENV: "test",
              DATABASE_URL: connectionString,
            },
          },
        );
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(0);
        expect(Boolean(result.stderr.trim())).toBe(false);
        let payload: unknown;
        try {
          payload = JSON.parse(result.stdout);
        } catch {
          throw new Error(
            "The scheduler CLI did not return its safe JSON result.",
          );
        }
        expect(payload).toMatchObject({
          job: "heartbeat",
          runKey: cliRunKey,
          recorded,
          recurrence: { runKey: cliRecurrenceKey, recorded, created: 0 },
          digest: { date: cliDate, workingDay: false, notified: 0, failed: 0 },
          failures: [],
        });
      }
      expect(
        await database.jobRun.count({ where: { runKey: cliRunKey } }),
      ).toBe(1);
      expect(await database.notification.count()).toBe(notices);
    });
  }, 45_000);
});
