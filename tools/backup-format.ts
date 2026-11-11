import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open, stat, unlink } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const BACKUP_PREFIX = "mahamm/postgres/v1/";
export const RETENTION_DAYS = 30;
const MAGIC = Buffer.from("MAHAMMBK\x01", "binary");
const HEADER_BYTES = MAGIC.length + 12;
const TAG_BYTES = 16;
const MAX_MANIFEST_BYTES = 65_536;
const managedKey =
  /^mahamm\/postgres\/v1\/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.enc$/;

export class BackupError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "BackupError";
  }
}

export interface SnapshotEvidence {
  tableRows: Readonly<Record<string, string>>;
  schemaSha256: string;
}

export interface BackupManifest extends SnapshotEvidence {
  version: 1;
  createdAt: string;
  postgresMajor: 16;
  archiveBytes: number;
  archiveSha256: string;
}

export function encryptionKey(value: string | undefined): Buffer {
  if (!value || value.length !== 44 || !/^[A-Za-z0-9+/]{43}=$/.test(value))
    throw new BackupError("BACKUP_KEY_INVALID");
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value)
    throw new BackupError("BACKUP_KEY_INVALID");
  return key;
}

export function isManagedKey(value: string): boolean {
  return !/[\r\n]/.test(value) && managedKey.test(value);
}

export function backupObjectKey(now: Date, uuid: string): string {
  if (!Number.isFinite(now.getTime()))
    throw new BackupError("BACKUP_TIME_INVALID");
  const key = `${BACKUP_PREFIX}${now.toISOString().replace(/[:.]/g, "-")}_${uuid}.enc`;
  if (!isManagedKey(key)) throw new BackupError("BACKUP_KEY_NAME_INVALID");
  return key;
}

export function expiredKeys(
  objects: readonly { key: string; modified: Date }[],
  now: Date,
  keep: string,
): string[] {
  const cutoff = now.getTime() - RETENTION_DAYS * 86_400_000;
  if (!Number.isFinite(cutoff)) throw new BackupError("BACKUP_TIME_INVALID");
  return objects
    .filter(
      ({ key, modified }) =>
        key !== keep &&
        isManagedKey(key) &&
        Number.isFinite(modified.getTime()) &&
        modified.getTime() < cutoff,
    )
    .map(({ key }) => key);
}

export async function fileDigest(
  path: string,
): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { bytes, sha256: hash.digest("hex") };
}

function parseManifest(value: unknown): BackupManifest {
  if (!value || typeof value !== "object")
    throw new BackupError("BACKUP_MANIFEST_INVALID");
  const m = value as Record<string, unknown>;
  if (
    m.version !== 1 ||
    m.postgresMajor !== 16 ||
    typeof m.createdAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(m.createdAt) ||
    !Number.isFinite(Date.parse(m.createdAt)) ||
    typeof m.archiveBytes !== "number" ||
    !Number.isSafeInteger(m.archiveBytes) ||
    m.archiveBytes <= 0 ||
    typeof m.archiveSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(m.archiveSha256) ||
    typeof m.schemaSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(m.schemaSha256) ||
    !m.tableRows ||
    typeof m.tableRows !== "object" ||
    Array.isArray(m.tableRows)
  )
    throw new BackupError("BACKUP_MANIFEST_INVALID");
  const rows = m.tableRows as Record<string, unknown>;
  const entries = Object.entries(rows);
  if (
    !["User", "Task", "Activity", "JobRun", "_prisma_migrations"].every(
      (name) => Object.hasOwn(rows, name),
    ) ||
    entries.length > 500 ||
    entries.some(
      ([name, count]) =>
        !name || typeof count !== "string" || !/^(0|[1-9][0-9]*)$/.test(count),
    )
  )
    throw new BackupError("BACKUP_MANIFEST_INVALID");
  return m as unknown as BackupManifest;
}

/** Header and encrypted manifest are authenticated together with the dump. */
export async function encryptArchive(
  archive: string,
  output: string,
  manifest: BackupManifest,
  key: Buffer,
): Promise<void> {
  parseManifest(manifest);
  const json = Buffer.from(JSON.stringify(manifest));
  if (json.length > MAX_MANIFEST_BYTES)
    throw new BackupError("BACKUP_MANIFEST_INVALID");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.length);
  const header = Buffer.concat([MAGIC, randomBytes(12)]);
  const cipher = createCipheriv(
    "aes-256-gcm",
    key,
    header.subarray(MAGIC.length),
  );
  cipher.setAAD(header);
  async function* payload() {
    yield length;
    yield json;
    yield* createReadStream(archive);
  }
  try {
    const file = await open(output, "wx", 0o600);
    await file.writeFile(header);
    await file.close();
    await pipeline(
      Readable.from(payload()),
      cipher,
      createWriteStream(output, { flags: "a", mode: 0o600 }),
    );
    const fileEnd = await open(output, "a");
    try {
      await fileEnd.writeFile(cipher.getAuthTag());
    } finally {
      await fileEnd.close();
    }
  } catch {
    await unlink(output).catch(() => undefined);
    throw new BackupError("BACKUP_ENCRYPT_FAILED");
  }
}

/** No archive is returned until GCM authentication and its content hash pass. */
export async function decryptArchive(
  encrypted: string,
  payloadPath: string,
  archivePath: string,
  key: Buffer,
): Promise<BackupManifest> {
  try {
    const size = (await stat(encrypted)).size;
    if (size <= HEADER_BYTES + TAG_BYTES + 4) throw new Error();
    const source = await open(encrypted, "r");
    const header = Buffer.alloc(HEADER_BYTES);
    const tag = Buffer.alloc(TAG_BYTES);
    try {
      await source.read(header, 0, header.length, 0);
      await source.read(tag, 0, tag.length, size - TAG_BYTES);
    } finally {
      await source.close();
    }
    if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      header.subarray(MAGIC.length),
    );
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    await pipeline(
      createReadStream(encrypted, {
        start: HEADER_BYTES,
        end: size - TAG_BYTES - 1,
      }),
      decipher,
      createWriteStream(payloadPath, { flags: "wx", mode: 0o600 }),
    );
    const payload = await open(payloadPath, "r");
    let manifest: BackupManifest;
    let length: number;
    try {
      const prefix = Buffer.alloc(4);
      if ((await payload.read(prefix, 0, 4, 0)).bytesRead !== 4)
        throw new Error();
      length = prefix.readUInt32BE();
      if (length === 0 || length > MAX_MANIFEST_BYTES) throw new Error();
      const json = Buffer.alloc(length);
      if ((await payload.read(json, 0, length, 4)).bytesRead !== length)
        throw new Error();
      manifest = parseManifest(JSON.parse(json.toString("utf8")));
    } finally {
      await payload.close();
    }
    await pipeline(
      createReadStream(payloadPath, { start: 4 + length }),
      createWriteStream(archivePath, { flags: "wx", mode: 0o600 }),
    );
    const digest = await fileDigest(archivePath);
    if (
      digest.bytes !== manifest.archiveBytes ||
      digest.sha256 !== manifest.archiveSha256
    )
      throw new Error();
    await unlink(payloadPath);
    return manifest;
  } catch {
    await Promise.all(
      [payloadPath, archivePath].map((path) =>
        unlink(path).catch(() => undefined),
      ),
    );
    throw new BackupError("BACKUP_ARCHIVE_INVALID");
  }
}
