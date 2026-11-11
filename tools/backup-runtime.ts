import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod } from "node:fs/promises";
import { finished, pipeline } from "node:stream/promises";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Client } from "pg";
import { BackupError, type SnapshotEvidence } from "./backup-format.ts";
import type { BackupDatabase, BackupStore } from "./backup.ts";
import { restoreTarget, type RestoreDatabase } from "./restore-backup.ts";

interface Connection {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  sslmode: "disable" | "require" | "verify-full";
}

export function postgresConnection(value: string | undefined): Connection {
  try {
    if (!value) throw new Error();
    const url = new URL(value);
    const database = decodeURIComponent(url.pathname.slice(1));
    const user = decodeURIComponent(url.username);
    const sslmode = url.searchParams.get("sslmode") ?? "disable";
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.hostname ||
      !/^[a-zA-Z0-9_]+$/.test(database) ||
      !user ||
      !["disable", "require", "verify-full"].includes(sslmode) ||
      [...url.searchParams.keys()].some(
        (key) => !["schema", "sslmode"].includes(key),
      )
    )
      throw new Error();
    return {
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: Number(url.port || "5432"),
      database,
      user,
      password: decodeURIComponent(url.password),
      sslmode: sslmode as Connection["sslmode"],
    };
  } catch {
    throw new BackupError("BACKUP_DATABASE_CONFIG_INVALID");
  }
}

function client(connection: Connection): Client {
  const database = new Client({
    host: connection.host,
    port: connection.port,
    database: connection.database,
    user: connection.user,
    password: connection.password,
    ssl:
      connection.sslmode === "disable"
        ? false
        : { rejectUnauthorized: connection.sslmode === "verify-full" },
    connectionTimeoutMillis: 10_000,
    query_timeout: 60_000,
    application_name: "mahamm-backup",
  });
  // A socket can fail while pg_dump owns the exported snapshot. pg marks the
  // client unqueryable; the next query fails closed. Suppress its otherwise
  // uncaught EventEmitter diagnostic, which can contain private database data.
  database.on("error", () => undefined);
  return database;
}

/** Exported for a real isolated drill; returns counts and schema only, never row values. */
export async function snapshotEvidence(
  database: Client,
): Promise<SnapshotEvidence> {
  const tables = await database.query<{ name: string }>(`
    SELECT tablename AS name FROM pg_catalog.pg_tables
    WHERE schemaname = 'public' ORDER BY tablename`);
  const tableRows: Record<string, string> = {};
  for (const { name } of tables.rows) {
    // Names come from pg_catalog; quote as identifiers, never interpolate a supplied value.
    const identifier = '"' + name.replaceAll('"', '""') + '"';
    const result = await database.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.${identifier}`,
    );
    tableRows[name] = result.rows[0].count;
  }
  const schema = await database.query(`
    SELECT 'column' AS kind, c.table_name AS object, c.column_name AS name,
      concat_ws('|',c.ordinal_position,c.udt_name,c.is_nullable,c.column_default,c.character_maximum_length) AS definition
    FROM information_schema.columns c WHERE c.table_schema='public'
    UNION ALL
    SELECT 'index', tablename, indexname, indexdef FROM pg_catalog.pg_indexes WHERE schemaname='public'
    UNION ALL
    SELECT 'constraint', t.relname, c.conname, pg_get_constraintdef(c.oid)
      FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='public'
    UNION ALL
    SELECT 'enum', t.typname, e.enumsortorder::text, e.enumlabel FROM pg_type t
      JOIN pg_enum e ON e.enumtypid=t.oid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public'
    UNION ALL
    SELECT 'extension', e.extname, '', e.extversion FROM pg_extension e
    ORDER BY kind, object, name, definition`);
  return {
    tableRows,
    schemaSha256: createHash("sha256")
      .update(JSON.stringify(schema.rows))
      .digest("hex"),
  };
}

function processEnvironment(connection: Connection): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    LANG: "C.UTF-8",
    NODE_ENV: "production",
    PGHOST: connection.host,
    PGPORT: String(connection.port),
    PGDATABASE: connection.database,
    PGUSER: connection.user,
    PGPASSWORD: connection.password,
    PGSSLMODE: connection.sslmode,
    PGCONNECT_TIMEOUT: "10",
    PGAPPNAME: "mahamm-backup",
  };
}

export function runPostgresTool(
  command: "pg_dump" | "pg_restore",
  args: readonly string[],
  connection: Connection,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      shell: false,
      windowsHide: true,
      env: processEnvironment(connection),
      // PostgreSQL diagnostics can contain private SQL/data. Never echo or retain them.
      stdio: "ignore",
      timeout: 15 * 60_000,
    });
    child.once("error", () =>
      reject(new BackupError("BACKUP_POSTGRES_TOOL_FAILED")),
    );
    child.once("close", (code) =>
      code === 0
        ? resolve()
        : reject(new BackupError("BACKUP_POSTGRES_TOOL_FAILED")),
    );
  });
}

export function postgresBackupDatabase(url: string): BackupDatabase {
  const connection = postgresConnection(url);
  return {
    async dump(file) {
      const database = client(connection);
      try {
        await database.connect();
        const version = await database.query<{ server_version_num: string }>(
          "SHOW server_version_num",
        );
        if (
          Math.floor(Number(version.rows[0].server_version_num) / 10_000) !== 16
        )
          throw new Error();
        await database.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const snapshot = await database.query<{ snapshot: string }>(
          "SELECT pg_export_snapshot() AS snapshot",
        );
        const evidence = await snapshotEvidence(database);
        await runPostgresTool(
          "pg_dump",
          [
            "--format=custom",
            "--compress=gzip:6",
            "--no-password",
            "--lock-wait-timeout=30s",
            `--snapshot=${snapshot.rows[0].snapshot}`,
            `--file=${file}`,
          ],
          connection,
        );
        await chmod(file, 0o600);
        await database.query("COMMIT");
        return evidence;
      } finally {
        await database.end().catch(() => undefined);
      }
    },
  };
}

export function postgresRestoreDatabase(url: string): RestoreDatabase {
  const connection = postgresConnection(restoreTarget(url).href);
  return {
    async assertEmpty() {
      const database = client(connection);
      try {
        await database.connect();
        const result = await database.query<{ name: string; objects: string }>(`
          SELECT current_database() AS name,
            ((SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%') +
             (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                WHERE n.nspname NOT IN ('pg_catalog','information_schema')) +
             (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
                WHERE n.nspname NOT IN ('pg_catalog','information_schema')) +
             (SELECT count(*) FROM pg_namespace WHERE nspname NOT IN ('pg_catalog','information_schema','public')
                AND nspname NOT LIKE 'pg_toast%' AND nspname NOT LIKE 'pg_temp%') +
             (SELECT count(*) FROM pg_extension WHERE extname <> 'plpgsql'))::text AS objects`);
        if (
          result.rows[0].name !== connection.database ||
          result.rows[0].objects !== "0"
        )
          throw new Error();
      } finally {
        await database.end().catch(() => undefined);
      }
    },
    async restore(file) {
      await runPostgresTool("pg_restore", ["--list", file], connection);
      await runPostgresTool(
        "pg_restore",
        [
          "--single-transaction",
          "--exit-on-error",
          "--no-owner",
          "--no-privileges",
          "--no-password",
          `--dbname=${connection.database}`,
          file,
        ],
        connection,
      );
    },
    async evidence() {
      const database = client(connection);
      try {
        await database.connect();
        return await snapshotEvidence(database);
      } finally {
        await database.end().catch(() => undefined);
      }
    },
  };
}

export function s3BackupStore(
  env: Readonly<Record<string, string | undefined>>,
): {
  store: BackupStore;
  close(): void;
} {
  const required = [
    "STORAGE_ENDPOINT",
    "STORAGE_REGION",
    "STORAGE_ACCESS_KEY_ID",
    "STORAGE_SECRET_ACCESS_KEY",
    "STORAGE_BACKUP_BUCKET",
  ] as const;
  if (required.some((key) => !env[key]))
    throw new BackupError("BACKUP_STORAGE_CONFIG_INVALID");
  let endpoint: URL;
  try {
    endpoint = new URL(env.STORAGE_ENDPOINT!);
  } catch {
    throw new BackupError("BACKUP_STORAGE_CONFIG_INVALID");
  }
  if (
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new BackupError("BACKUP_STORAGE_CONFIG_INVALID");
  const bucket = env.STORAGE_BACKUP_BUCKET!;
  const s3 = new S3Client({
    endpoint: endpoint.href,
    region: env.STORAGE_REGION!,
    credentials: {
      accessKeyId: env.STORAGE_ACCESS_KEY_ID!,
      secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY!,
    },
    forcePathStyle: false,
    maxAttempts: 3,
    requestHandler: { connectionTimeout: 10_000, requestTimeout: 300_000 },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return {
    close: () => s3.destroy(),
    store: {
      async put(key, file, bytes, sha256) {
        const body = createReadStream(file);
        try {
          await s3.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: body,
              ContentLength: bytes,
              ContentType: "application/octet-stream",
              Metadata: { sha256 },
            }),
          );
        } finally {
          body.destroy();
          await finished(body).catch(() => undefined);
        }
      },
      async head(key) {
        const result = await s3.send(
          new HeadObjectCommand({ Bucket: bucket, Key: key }),
        );
        if (result.ContentLength === undefined) throw new Error();
        return { bytes: result.ContentLength, sha256: result.Metadata?.sha256 };
      },
      async download(key, file) {
        const result = await s3.send(
          new GetObjectCommand({ Bucket: bucket, Key: key }),
        );
        if (!result.Body) throw new Error();
        await pipeline(
          result.Body.transformToWebStream(),
          createWriteStream(file, { flags: "wx", mode: 0o600 }),
        );
      },
      async list(prefix, token) {
        const result = await s3.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix,
            ContinuationToken: token,
          }),
        );
        if (result.IsTruncated && !result.NextContinuationToken)
          throw new Error();
        return {
          objects: (result.Contents ?? []).flatMap((object) =>
            object.Key && object.LastModified
              ? [{ key: object.Key, modified: object.LastModified }]
              : [],
          ),
          next: result.IsTruncated ? result.NextContinuationToken : undefined,
        };
      },
      async remove(keys) {
        for (let start = 0; start < keys.length; start += 1000) {
          const result = await s3.send(
            new DeleteObjectsCommand({
              Bucket: bucket,
              Delete: {
                Objects: keys
                  .slice(start, start + 1000)
                  .map((Key) => ({ Key })),
                Quiet: true,
              },
            }),
          );
          if (result.Errors?.length) throw new Error();
        }
      },
    },
  };
}
