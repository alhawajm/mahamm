import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DeleteObjectsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Client } from "pg";
import { describe, expect, test, vi } from "vitest";
import {
  BACKUP_PREFIX,
  backupObjectKey,
  decryptArchive,
  encryptArchive,
  encryptionKey,
  expiredKeys,
  fileDigest,
  isManagedKey,
  type BackupManifest,
  type SnapshotEvidence,
} from "../../tools/backup-format.ts";
import {
  postgresConnection,
  postgresBackupDatabase,
  postgresRestoreDatabase,
  s3BackupStore,
} from "../../tools/backup-runtime.ts";
import {
  privateWorkspace,
  runBackup,
  type BackupStore,
} from "../../tools/backup.ts";
import {
  restoreTarget,
  runRestore,
  type RestoreDatabase,
} from "../../tools/restore-backup.ts";

const now = new Date("2026-11-11T07:00:00.000Z");
const uuid = "00000000-0000-4000-8000-000000000001";
const objectKey = backupObjectKey(now, uuid);
const key = Buffer.alloc(32, 7);
const evidence: SnapshotEvidence = {
  tableRows: {
    User: "9",
    Task: "60",
    Activity: "75",
    JobRun: "2",
    _prisma_migrations: "1",
  },
  schemaSha256: "b".repeat(64),
};
const archive = Buffer.from(
  "PGDMP synthetic private Arabic fixture رائدات\0".repeat(20),
);

function fixtureStore() {
  const objects = new Map<
    string,
    { body: Buffer; modified: Date; sha256: string }
  >();
  const store: BackupStore = {
    put: vi.fn(async (name, file, _bytes, sha256) => {
      objects.set(name, { body: await readFile(file), modified: now, sha256 });
    }),
    head: vi.fn(async (name) => {
      const object = objects.get(name)!;
      return { bytes: object.body.length, sha256: object.sha256 };
    }),
    list: vi.fn(async () => ({
      objects: [...objects].map(([name, object]) => ({
        key: name,
        modified: object.modified,
      })),
    })),
    remove: vi.fn(async (names) => {
      for (const name of names) objects.delete(name);
    }),
    download: vi.fn(async (name, file) => {
      await writeFile(file, objects.get(name)!.body, {
        flag: "wx",
        mode: 0o600,
      });
    }),
  };
  return { objects, store };
}

function fixtureDatabase() {
  return {
    dump: vi.fn(async (file: string) => {
      await writeFile(file, archive);
      return evidence;
    }),
  };
}

function restoreDatabase(): RestoreDatabase {
  return {
    assertEmpty: vi.fn(async () => undefined),
    restore: vi.fn(async () => undefined),
    evidence: vi.fn(async () => evidence),
  };
}

async function encryptedFixture(directory: string, mismatch = false) {
  const plain = join(directory, "original.dump");
  const encrypted = join(directory, "original.enc");
  await writeFile(plain, archive);
  const digest = await fileDigest(plain);
  const manifest: BackupManifest = {
    ...evidence,
    version: 1,
    postgresMajor: 16,
    createdAt: now.toISOString(),
    archiveBytes: digest.bytes,
    archiveSha256: mismatch ? "a".repeat(64) : digest.sha256,
  };
  await encryptArchive(plain, encrypted, manifest, key);
  return { encrypted, manifest };
}

describe("encrypted backup format", () => {
  test("authenticates the manifest and binary archive without losing Arabic or NUL bytes", async () => {
    await privateWorkspace(async (directory) => {
      const fixture = await encryptedFixture(directory);
      const encrypted = await readFile(fixture.encrypted);
      expect(encrypted.includes(Buffer.from("رائدات"))).toBe(false);
      const output = join(directory, "output.dump");
      const manifest = await decryptArchive(
        fixture.encrypted,
        join(directory, "payload"),
        output,
        key,
      );
      expect(manifest).toEqual(fixture.manifest);
      expect(await readFile(output)).toEqual(archive);
      await expect(readFile(join(directory, "payload"))).rejects.toMatchObject({
        code: "ENOENT",
      });
    });
  });
  test.each(["header", "ciphertext", "tag", "truncated", "wrong key"])(
    "rejects %s before returning plaintext",
    async (kind) => {
      await privateWorkspace(async (directory) => {
        const { encrypted } = await encryptedFixture(directory);
        let contents = await readFile(encrypted);
        if (kind === "header") contents[0] ^= 1;
        if (kind === "ciphertext") contents[30] ^= 1;
        if (kind === "tag") contents[contents.length - 1] ^= 1;
        if (kind === "truncated") contents = contents.subarray(0, 12);
        await writeFile(encrypted, contents);
        const output = join(directory, "output.dump");
        const payload = join(directory, "payload");
        await expect(
          decryptArchive(
            encrypted,
            payload,
            output,
            kind === "wrong key" ? Buffer.alloc(32, 8) : key,
          ),
        ).rejects.toThrow("BACKUP_ARCHIVE_INVALID");
        await expect(readFile(output)).rejects.toMatchObject({
          code: "ENOENT",
        });
        await expect(readFile(payload)).rejects.toMatchObject({
          code: "ENOENT",
        });
      });
    },
  );
  test("checks the decrypted archive hash as well as GCM authentication", async () => {
    await privateWorkspace(async (directory) => {
      const { encrypted } = await encryptedFixture(directory, true);
      await expect(
        decryptArchive(
          encrypted,
          join(directory, "payload"),
          join(directory, "output"),
          key,
        ),
      ).rejects.toThrow("BACKUP_ARCHIVE_INVALID");
    });
  });
  test("uses a fresh nonce for each archive with the same key", async () => {
    await privateWorkspace(async (directory) => {
      const first = await encryptedFixture(directory);
      const second = join(directory, "second.enc");
      await encryptArchive(
        join(directory, "original.dump"),
        second,
        first.manifest,
        key,
      );
      expect(await readFile(first.encrypted)).not.toEqual(
        await readFile(second),
      );
    });
  });
  test.each([
    undefined,
    "",
    "secret",
    Buffer.alloc(31).toString("base64"),
    Buffer.alloc(33).toString("base64"),
    key.toString("base64") + "\n",
  ])("rejects a missing or malformed encryption key", (value) => {
    expect(() => encryptionKey(value)).toThrow("BACKUP_KEY_INVALID");
  });
  test("requires canonical base64 encoding of exactly 32 bytes", () => {
    expect(encryptionKey(key.toString("base64"))).toEqual(key);
  });
});

describe("retention and backup failure boundaries", () => {
  test("retains the exact 30-day boundary and prunes only managed, older objects", () => {
    const boundary = new Date(now.getTime() - 30 * 86_400_000);
    const old = new Date(boundary.getTime() - 1);
    const olderKey = backupObjectKey(new Date("2026-10-01T00:00:00Z"), uuid);
    const boundaryKey = backupObjectKey(boundary, uuid);
    expect(
      expiredKeys(
        [
          { key: olderKey, modified: old },
          { key: boundaryKey, modified: boundary },
          { key: objectKey, modified: old },
          { key: "attachments/private.pdf", modified: old },
          { key: BACKUP_PREFIX + "unknown.enc", modified: old },
          { key: olderKey + "\n", modified: old },
          { key: olderKey, modified: new Date(NaN) },
        ],
        now,
        objectKey,
      ),
    ).toEqual([olderKey]);
    expect(isManagedKey(objectKey)).toBe(true);
    expect(() => backupObjectKey(new Date(NaN), uuid)).toThrow();
  });
  test("uploads ciphertext, verifies head, follows retention pages, then cleans temporary files", async () => {
    const { store, objects } = fixtureStore();
    const olderKey = backupObjectKey(new Date("2026-09-01T00:00:00Z"), uuid);
    const list = vi.mocked(store.list);
    list
      .mockResolvedValueOnce({ objects: [], next: "page2" })
      .mockResolvedValueOnce({
        objects: [
          { key: olderKey, modified: new Date("2026-09-01T00:00:00Z") },
        ],
      });
    const database = fixtureDatabase();
    const result = await runBackup({ database, store, key, now, uuid });
    expect(result).toMatchObject({ key: objectKey, pruned: 1, evidence });
    expect(store.head).toHaveBeenCalledWith(objectKey);
    expect(store.list).toHaveBeenNthCalledWith(2, BACKUP_PREFIX, "page2");
    expect(store.remove).toHaveBeenCalledWith([olderKey]);
    expect(objects.get(objectKey)!.body.includes(Buffer.from("رائدات"))).toBe(
      false,
    );
    const plainPath = database.dump.mock.calls[0][0];
    await expect(readFile(plainPath)).rejects.toMatchObject({ code: "ENOENT" });
  });
  test("never uploads or prunes after pg_dump failure", async () => {
    const { store } = fixtureStore();
    const database = {
      dump: vi.fn(async () => {
        throw new Error("private SQL and password");
      }),
    };
    await expect(
      runBackup({ database, store, key, now, uuid }),
    ).rejects.toThrow("BACKUP_DUMP_FAILED");
    expect(store.put).not.toHaveBeenCalled();
    expect(store.list).not.toHaveBeenCalled();
  });
  test.each(["put", "head", "size", "hash", "download", "stored bytes"])(
    "does not prune after upload verification failure: %s",
    async (failure) => {
      const { store } = fixtureStore();
      if (failure === "put")
        vi.mocked(store.put).mockRejectedValue(new Error("private credential"));
      if (failure === "head")
        vi.mocked(store.head).mockRejectedValue(
          new Error("private credential"),
        );
      if (failure === "download")
        vi.mocked(store.download).mockRejectedValue(
          new Error("private credential"),
        );
      if (failure === "stored bytes")
        vi.mocked(store.download).mockImplementation(async (_name, file) => {
          await writeFile(file, "corrupt stored bytes");
        });
      if (failure === "size")
        vi.mocked(store.head).mockResolvedValue({
          bytes: 1,
          sha256: "invalid",
        });
      if (failure === "hash")
        vi.mocked(store.head).mockImplementation(async () => ({
          bytes: vi.mocked(store.put).mock.calls[0][2],
          sha256: "invalid",
        }));
      await expect(
        runBackup({ database: fixtureDatabase(), store, key, now, uuid }),
      ).rejects.toThrow("BACKUP_UPLOAD_FAILED");
      expect(store.list).not.toHaveBeenCalled();
      expect(store.remove).not.toHaveBeenCalled();
    },
  );
  test.each(["list", "delete", "pagination loop"])(
    "fails non-silently on retention %s errors",
    async (failure) => {
      const { store } = fixtureStore();
      if (failure === "list")
        vi.mocked(store.list).mockRejectedValue(
          new Error("private credential"),
        );
      if (failure === "delete") {
        vi.mocked(store.list).mockResolvedValue({
          objects: [
            {
              key: backupObjectKey(new Date("2026-09-01T00:00:00Z"), uuid),
              modified: new Date("2026-09-01T00:00:00Z"),
            },
          ],
        });
        vi.mocked(store.remove).mockRejectedValue(
          new Error("private credential"),
        );
      }
      if (failure === "pagination loop")
        vi.mocked(store.list).mockResolvedValue({ objects: [], next: "same" });
      await expect(
        runBackup({ database: fixtureDatabase(), store, key, now, uuid }),
      ).rejects.toThrow("BACKUP_RETENTION_FAILED");
    },
  );
});

describe("isolated restore safety", () => {
  test.each([
    undefined,
    "",
    "postgres://u:p@production.invalid:5555/mahamm_restore_drill",
    "postgres://u:p@localhost/mahamm_restore_drill",
    "postgres://u:p@127.0.0.1:5432/mahamm_restore_drill",
    "postgres://u:p@127.0.0.1:5433/mahamm_restore_drill",
    "postgres://u:p@127.0.0.1:5555/mahamm_test",
    "postgres://u:p@127.0.0.1:5555/mahamm_restore_drill?host=production.invalid",
    "postgres://u:p@127.0.0.1:5555/mahamm_restore_drill?service=production",
  ])("rejects an unsafe restore destination", (value) => {
    expect(() => restoreTarget(value)).toThrow("RESTORE_TARGET_UNSAFE");
  });
  test("allows a deliberate loopback scratch database and rejects unsafe factory callers too", () => {
    expect(
      restoreTarget("postgres://u:p@[::1]:5549/mahamm_restore_drill").hostname,
    ).toBe("[::1]");
    expect(() =>
      postgresRestoreDatabase(
        "postgres://u:p@production.invalid:5555/mahamm_restore_drill",
      ),
    ).toThrow("RESTORE_TARGET_UNSAFE");
  });
  test("round-trips an uploaded backup and checks source schema/table evidence", async () => {
    const { store } = fixtureStore();
    await runBackup({ database: fixtureDatabase(), store, key, now, uuid });
    const database = restoreDatabase();
    expect(await runRestore({ objectKey, key, store, database })).toEqual({
      createdAt: now.toISOString(),
      evidence,
    });
    expect(database.assertEmpty).toHaveBeenCalledOnce();
    expect(database.restore).toHaveBeenCalledOnce();
  });
  test("does not access the destination before authentication of a tampered archive", async () => {
    const { store, objects } = fixtureStore();
    await runBackup({ database: fixtureDatabase(), store, key, now, uuid });
    objects.get(objectKey)!.body[30] ^= 1;
    const database = restoreDatabase();
    await expect(
      runRestore({ objectKey, key, store, database }),
    ).rejects.toThrow("BACKUP_ARCHIVE_INVALID");
    expect(database.assertEmpty).not.toHaveBeenCalled();
    expect(database.restore).not.toHaveBeenCalled();
  });
  test.each(["nonempty", "restore", "counts", "schema"])(
    "rejects a %s restore failure without reporting success",
    async (failure) => {
      const { store } = fixtureStore();
      await runBackup({ database: fixtureDatabase(), store, key, now, uuid });
      const database = restoreDatabase();
      if (failure === "nonempty")
        vi.mocked(database.assertEmpty).mockRejectedValue(
          new Error("not empty"),
        );
      if (failure === "restore")
        vi.mocked(database.restore).mockRejectedValue(new Error("private SQL"));
      if (failure === "counts")
        vi.mocked(database.evidence).mockResolvedValue({
          ...evidence,
          tableRows: { ...evidence.tableRows, Task: "59" },
        });
      if (failure === "schema")
        vi.mocked(database.evidence).mockResolvedValue({
          ...evidence,
          schemaSha256: "c".repeat(64),
        });
      const code =
        failure === "nonempty"
          ? "RESTORE_TARGET_NOT_EMPTY"
          : failure === "restore"
            ? "RESTORE_DATABASE_FAILED"
            : "RESTORE_EVIDENCE_MISMATCH";
      await expect(
        runRestore({ objectKey, key, store, database }),
      ).rejects.toThrow(code);
      if (failure === "nonempty")
        expect(database.restore).not.toHaveBeenCalled();
    },
  );
});

describe("S3 provider adapter failure handling", () => {
  const storageEnv = {
    STORAGE_ENDPOINT: "https://s3.example.invalid",
    STORAGE_REGION: "unit-region",
    STORAGE_ACCESS_KEY_ID: "synthetic-access-key",
    STORAGE_SECRET_ACCESS_KEY: "synthetic-secret-key",
    STORAGE_BACKUP_BUCKET: "synthetic-private-bucket",
  };
  test("fails on partial deletion errors and respects the 1000-object API limit", async () => {
    const send = vi.spyOn(S3Client.prototype, "send");
    send
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce({ Errors: [{ Code: "AccessDenied" }] } as never);
    const storage = s3BackupStore(storageEnv);
    try {
      await expect(
        storage.store.remove(
          Array.from({ length: 1001 }, (_, index) => `${index}`),
        ),
      ).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(2);
      const first = send.mock.calls[0][0] as DeleteObjectsCommand;
      const second = send.mock.calls[1][0] as DeleteObjectsCommand;
      expect(first.input.Delete?.Objects).toHaveLength(1000);
      expect(second.input.Delete?.Objects).toHaveLength(1);
    } finally {
      storage.close();
      send.mockRestore();
    }
  });
  test("rejects incomplete pagination rather than silently skipping retention objects", async () => {
    const send = vi.spyOn(S3Client.prototype, "send");
    send.mockResolvedValueOnce({ IsTruncated: true } as never);
    const storage = s3BackupStore(storageEnv);
    try {
      await expect(storage.store.list(BACKUP_PREFIX)).rejects.toThrow();
    } finally {
      storage.close();
      send.mockRestore();
    }
  });
  test("uploads privately without unsupported provider-side encryption or ACL options", async () => {
    const send = vi.spyOn(S3Client.prototype, "send");
    send.mockResolvedValueOnce({} as never);
    const storage = s3BackupStore(storageEnv);
    try {
      await privateWorkspace(async (directory) => {
        const file = join(directory, "encrypted");
        await writeFile(file, "synthetic encrypted bytes");
        await storage.store.put(objectKey, file, 25, "a".repeat(64));
        const command = send.mock.calls[0][0] as PutObjectCommand;
        expect(command.input).toMatchObject({
          Bucket: storageEnv.STORAGE_BACKUP_BUCKET,
          Key: objectKey,
          ContentLength: 25,
          Metadata: { sha256: "a".repeat(64) },
        });
        expect(command.input.ACL).toBeUndefined();
        expect(command.input.ServerSideEncryption).toBeUndefined();
      });
    } finally {
      storage.close();
      send.mockRestore();
    }
  });
});

describe("configuration and CLI privacy", () => {
  test("handles emitted PostgreSQL socket errors without diagnostics or an uncaught event", async () => {
    const diagnostic = new Error("private database diagnostic must not escape");
    const connect = vi
      .spyOn(Client.prototype, "connect")
      .mockImplementation(function (this: Client) {
        expect(this.listenerCount("error")).toBe(1);
        expect(() => this.emit("error", diagnostic)).not.toThrow();
        return Promise.reject(diagnostic);
      });
    const end = vi.spyOn(Client.prototype, "end").mockResolvedValue(undefined);
    const log = vi.spyOn(console, "error");
    const { store } = fixtureStore();
    try {
      const database = postgresBackupDatabase(
        "postgres://u:p@127.0.0.1:5549/mahamm_backup_source",
      );
      await expect(
        runBackup({ database, store, key, now, uuid }),
      ).rejects.toThrow("BACKUP_DUMP_FAILED");
      expect(store.put).not.toHaveBeenCalled();
      expect(end).toHaveBeenCalledOnce();
      expect(log).not.toHaveBeenCalled();
    } finally {
      connect.mockRestore();
      end.mockRestore();
      log.mockRestore();
    }
  });
  test("removes Prisma schema query parameters before passing connection fields to pg tools", () => {
    expect(
      postgresConnection(
        "postgres://user:password@localhost:5549/mahamm_restore_drill?schema=public",
      ),
    ).toMatchObject({
      host: "localhost",
      port: 5549,
      database: "mahamm_restore_drill",
      user: "user",
      password: "password",
      sslmode: "disable",
    });
    expect(() =>
      postgresConnection("postgres://u:p@localhost:5549/name?options=private"),
    ).toThrow("BACKUP_DATABASE_CONFIG_INVALID");
    expect(() => s3BackupStore({})).toThrow("BACKUP_STORAGE_CONFIG_INVALID");
  });
  test.each(["backup-cli.mjs", "restore-backup-cli.mjs"])(
    "%s fails nonzero without leaking supplied secret values",
    (script) => {
      const sentinel = "private-do-not-print";
      const result = spawnSync(
        process.execPath,
        [fileURLToPath(new URL(`../../tools/${script}`, import.meta.url))],
        {
          cwd: process.cwd(),
          encoding: "utf8",
          timeout: 15_000,
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            NODE_ENV: "test",
            BACKUP_ENCRYPTION_KEY: sentinel,
            BACKUP_DATABASE_URL: sentinel,
            RESTORE_DATABASE_URL: sentinel,
          },
        },
      );
      expect(result.status).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).not.toContain(sentinel);
      expect(JSON.parse(result.stderr)).toMatchObject({ ok: false });
    },
  );
});
