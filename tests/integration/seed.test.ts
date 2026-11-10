import { createHash } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";

import { seedDatabase } from "../../prisma/seed";
import { SEED_REFERENCE_ISO } from "../../prisma/seed-data";
import { PrismaClient } from "../../src/generated/prisma/client";

function requireTestDatabaseUrl(): string {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) {
    throw new Error(
      "TEST_DATABASE_URL is required for seed integration tests.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL URL.");
  }

  if (
    !["postgres:", "postgresql:"].includes(parsed.protocol) ||
    !decodeURIComponent(parsed.pathname.slice(1)).endsWith("_test")
  ) {
    throw new Error(
      "Seed integration tests require a dedicated PostgreSQL database ending in _test.",
    );
  }

  return value;
}

// Validate before constructing either client. Never fall back to DATABASE_URL.
const connectionString = requireTestDatabaseUrl();
const database = new PrismaClient({
  adapter: new PrismaPg({ connectionString, connectionTimeoutMillis: 5_000 }),
});
const catalog = new Pool({ connectionString, connectionTimeoutMillis: 5_000 });

type DatabaseSnapshot = Record<string, string[]>;

function expectSameSnapshot(
  actual: DatabaseSnapshot,
  expected: DatabaseSnapshot,
): void {
  expect(Object.keys(actual)).toEqual(Object.keys(expected));
  for (const table of Object.keys(expected)) {
    // Compare all values without exposing private fixture content in failures.
    const digest = (rows: string[]) =>
      createHash("sha256").update(JSON.stringify(rows)).digest("hex");
    expect(digest(actual[table]), `${table} values changed`).toBe(
      digest(expected[table]),
    );
  }
}

async function snapshotEveryTable(): Promise<DatabaseSnapshot> {
  const tables = await catalog.query<{ table_name: string }>(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `);
  const snapshot: DatabaseSnapshot = {};

  for (const { table_name: tableName } of tables.rows) {
    const identifier = `"${tableName.replaceAll('"', '""')}"`;
    // Catalog-derived identifiers are quoted; JSON text retains every column,
    // including timestamp precision, audit records and implicit relation rows.
    const result = await catalog.query<{ row: string }>(`
      SELECT to_jsonb(snapshot_row)::text AS row
      FROM public.${identifier} AS snapshot_row
      ORDER BY to_jsonb(snapshot_row)::text
    `);
    snapshot[tableName] = result.rows.map(({ row }) => row);
  }

  return snapshot;
}

describe("deterministic development seed on dedicated PostgreSQL", () => {
  let firstSeed: DatabaseSnapshot;
  let secondSeed: DatabaseSnapshot;

  beforeAll(async () => {
    const migrations = await catalog.query<{ count: number }>(`
      SELECT count(*)::integer AS count
      FROM public._prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
    `);
    expect(migrations.rows[0]?.count).toBeGreaterThan(0);

    await seedDatabase(database);
    firstSeed = await snapshotEveryTable();
    await seedDatabase(database);
    secondSeed = await snapshotEveryTable();
  }, 60_000);

  afterAll(async () => {
    await Promise.all([database.$disconnect(), catalog.end()]);
  });

  test("creates the specified fixture counts and event-template links", async () => {
    const result = await catalog.query<Record<string, number>>(`
      SELECT
        (SELECT count(*)::integer FROM "Task") AS tasks,
        (SELECT count(*)::integer FROM "User") AS users,
        (SELECT count(*)::integer FROM "Department") AS departments,
        (SELECT count(*)::integer FROM "Project") AS projects,
        (SELECT count(*)::integer FROM "Template") AS templates,
        (SELECT count(*)::integer FROM "TemplateItem") AS template_items,
        (SELECT count(*)::integer FROM "Setting") AS settings,
        (SELECT count(*)::integer
         FROM "Task" task JOIN "Project" project ON project.id = task."projectId"
         WHERE project.type = 'EVENT' AND task."templateItemId" IS NOT NULL)
          AS event_template_links
    `);

    expect(result.rows[0]).toEqual({
      tasks: 60,
      users: 9,
      departments: 4,
      projects: 3,
      templates: 1,
      template_items: 17,
      settings: 17,
      event_template_links: 17,
    });
  });

  test("matches each planned task owner and date with a DayPlan", async () => {
    type PlanDate = { user_id: string; date: string };
    const plannedTasks = await catalog.query<PlanDate>(
      `SELECT DISTINCT "ownerId" AS user_id, "plannedDate"::text AS date
       FROM "Task"
       WHERE "plannedDate" = ($1::timestamptz AT TIME ZONE 'Asia/Bahrain')::date
       ORDER BY user_id, date`,
      [SEED_REFERENCE_ISO],
    );
    const plans = await catalog.query<PlanDate>(
      `SELECT "userId" AS user_id, date::text AS date
       FROM "DayPlan"
       WHERE date = ($1::timestamptz AT TIME ZONE 'Asia/Bahrain')::date
       ORDER BY user_id, date`,
      [SEED_REFERENCE_ISO],
    );

    expect(plannedTasks.rows.length).toBeGreaterThan(0);
    expect(plans.rows).toEqual(plannedTasks.rows);
  });

  test("includes overdue, rollover, blocked, review, executive and private examples", async () => {
    const result = await catalog.query<Record<string, number>>(
      `SELECT
        count(*) FILTER (WHERE "rolloverCount" = 3)::integer AS rolled_three,
        count(*) FILTER (
          WHERE "isBlocked" AND length(trim("blockedReason")) > 0
            AND "blockedSince" IS NOT NULL
        )::integer AS blocked,
        count(*) FILTER (
          WHERE status = 'IN_REVIEW' AND "reviewerId" IS NOT NULL
        )::integer AS in_review,
        count(*) FILTER (WHERE "isPrivate")::integer AS private_tasks,
        count(*) FILTER (
          WHERE acceptance = 'PENDING'
            AND "requesterId" IN (SELECT id FROM "User" WHERE role = 'EXECUTIVE')
        )::integer AS executive_pending,
        count(*) FILTER (
          WHERE acceptance = 'ACCEPTED' AND status IN ('TODO', 'IN_PROGRESS', 'IN_REVIEW')
            AND "dueDate" < ($1::timestamptz AT TIME ZONE 'Asia/Bahrain')::date
        )::integer AS overdue,
        count(*) FILTER (
          WHERE acceptance = 'ACCEPTED' AND ("dueDate" IS NULL OR "ownerId" IS NULL)
        )::integer AS accepted_without_owner_or_date
       FROM "Task"`,
      [SEED_REFERENCE_ISO],
    );
    const examples = result.rows[0];

    expect(examples.rolled_three).toBeGreaterThanOrEqual(1);
    expect(examples.blocked).toBeGreaterThanOrEqual(1);
    expect(examples.in_review).toBeGreaterThanOrEqual(1);
    expect(examples.executive_pending).toBeGreaterThanOrEqual(1);
    expect(examples.overdue).toBeGreaterThanOrEqual(1);
    expect(examples.private_tasks).toBe(2);
    expect(examples.accepted_without_owner_or_date).toBe(0);
  });

  test("provides two completions in each of twelve completed Bahrain work weeks", async () => {
    const result = await catalog.query<{
      week_start: string;
      completed: number;
    }>(`
      SELECT to_char(
        date_trunc('week', ("completedAt" AT TIME ZONE 'Asia/Bahrain') + interval '1 day')
          - interval '1 day',
        'YYYY-MM-DD'
      ) AS week_start, count(*)::integer AS completed
      FROM "Task"
      WHERE status = 'DONE'
      GROUP BY week_start
      ORDER BY week_start
    `);

    expect(SEED_REFERENCE_ISO).toBe("2026-10-28T07:00:00.000Z");
    expect(result.rows).toEqual(
      [
        "2026-08-02",
        "2026-08-09",
        "2026-08-16",
        "2026-08-23",
        "2026-08-30",
        "2026-09-06",
        "2026-09-13",
        "2026-09-20",
        "2026-09-27",
        "2026-10-04",
        "2026-10-11",
        "2026-10-18",
      ].map((weekStart) => ({ week_start: weekStart, completed: 2 })),
    );
  });

  test("preserves all table values after the second seed", async () => {
    expect(Object.keys(firstSeed)).toEqual(
      expect.arrayContaining([
        "_prisma_migrations",
        "User",
        "Task",
        "Activity",
      ]),
    );
    const relations = await catalog.query<{ table_name: string }>(`
      SELECT source.relname AS table_name
      FROM pg_constraint constraint_record
      JOIN pg_class source ON source.oid = constraint_record.conrelid
      JOIN pg_namespace namespace ON namespace.oid = source.relnamespace
      JOIN pg_class target ON target.oid = constraint_record.confrelid
      WHERE constraint_record.contype = 'f' AND namespace.nspname = 'public'
        AND target.relname IN ('Department', 'Project')
      GROUP BY source.relname
      HAVING count(DISTINCT target.relname) = 2
    `);
    expect(relations.rows.length).toBeGreaterThan(0);
    for (const { table_name: tableName } of relations.rows) {
      expect(firstSeed[tableName]?.length).toBeGreaterThan(0);
    }
    expectSameSnapshot(secondSeed, firstSeed);
  });

  test("refuses production seeding and leaves every table unchanged", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      await expect(seedDatabase(database)).rejects.toThrow(/production/i);
    } finally {
      vi.unstubAllEnvs();
    }

    expectSameSnapshot(await snapshotEveryTable(), secondSeed);
  });

  test("preserves date/instant storage and independent audit references", async () => {
    const columns = await catalog.query<{
      table_name: string;
      column_name: string;
      udt_name: string;
    }>(`
      SELECT table_name, column_name, udt_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'
    `);
    const types = new Map(
      columns.rows.map((column) => [
        `${column.table_name}.${column.column_name}`,
        column.udt_name,
      ]),
    );

    for (const name of [
      "Project.eventDate",
      "Task.dueDate",
      "Task.plannedDate",
      "DayPlan.date",
      "Holiday.date",
      "WeeklyReview.weekStart",
      "Recurrence.nextDate",
    ]) {
      expect(types.get(name), name).toBe("date");
    }

    const instants = columns.rows.filter((column) =>
      ["timestamp", "timestamptz"].includes(column.udt_name),
    );
    expect(instants.length).toBeGreaterThanOrEqual(28);
    for (const column of instants) {
      expect(
        column.udt_name,
        `${column.table_name}.${column.column_name}`,
      ).toBe("timestamptz");
    }
    for (const name of [
      "User.updatedAt",
      "Project.updatedAt",
      "Task.updatedAt",
    ]) {
      expect(types.get(name), name).toBe("timestamptz");
    }

    const auditForeignKeys = await catalog.query<{ count: number }>(`
      SELECT count(*)::integer AS count
      FROM pg_constraint constraint_record
      JOIN pg_class source ON source.oid = constraint_record.conrelid
      JOIN pg_namespace namespace ON namespace.oid = source.relnamespace
      WHERE constraint_record.contype = 'f' AND namespace.nspname = 'public'
        AND source.relname = 'Activity'
    `);
    expect(auditForeignKeys.rows[0]?.count).toBe(0);
  });

  test("installs pg_trgm and searchText GIN indexes for tasks and projects", async () => {
    const extension = await catalog.query<{ extname: string }>(
      "SELECT extname FROM pg_extension WHERE extname = 'pg_trgm'",
    );
    expect(extension.rows).toEqual([{ extname: "pg_trgm" }]);

    const indexes = await catalog.query<{
      tablename: string;
      indexdef: string;
    }>(`
      SELECT tablename, indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename IN ('Task', 'Project')
    `);
    for (const table of ["Task", "Project"]) {
      expect(
        indexes.rows.some(
          (index) =>
            index.tablename === table &&
            /USING gin/i.test(index.indexdef) &&
            index.indexdef.includes('"searchText"') &&
            index.indexdef.includes("gin_trgm_ops"),
        ),
        `${table}.searchText trigram index`,
      ).toBe(true);
    }
  });
});
