import { join } from "node:path";
import {
  BackupError,
  decryptArchive,
  isManagedKey,
  type SnapshotEvidence,
} from "./backup-format.ts";
import { privateWorkspace, type BackupStore } from "./backup.ts";

export interface RestoreDatabase {
  assertEmpty(): Promise<void>;
  restore(file: string): Promise<void>;
  evidence(): Promise<SnapshotEvidence>;
}

export function restoreTarget(value: string | undefined): URL {
  try {
    if (!value) throw new Error();
    const url = new URL(value);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      !url.port ||
      ["5432", "5433"].includes(url.port) ||
      !/^\/mahamm_restore_[a-z0-9_]+$/.test(url.pathname) ||
      url.searchParams.has("host") ||
      url.searchParams.has("hostaddr") ||
      url.searchParams.has("service")
    )
      throw new Error();
    return url;
  } catch {
    throw new BackupError("RESTORE_TARGET_UNSAFE");
  }
}

function sameEvidence(a: SnapshotEvidence, b: SnapshotEvidence): boolean {
  const keys = Object.keys(a.tableRows).sort();
  return (
    a.schemaSha256 === b.schemaSha256 &&
    keys.length === Object.keys(b.tableRows).length &&
    keys.every((key) => a.tableRows[key] === b.tableRows[key])
  );
}

export async function runRestore(input: {
  objectKey: string;
  key: Buffer;
  store: BackupStore;
  database: RestoreDatabase;
}): Promise<{ createdAt: string; evidence: SnapshotEvidence }> {
  if (!isManagedKey(input.objectKey))
    throw new BackupError("RESTORE_OBJECT_KEY_INVALID");
  return privateWorkspace(async (directory) => {
    const encrypted = join(directory, "archive.enc");
    const archive = join(directory, "archive.dump");
    try {
      await input.store.download(input.objectKey, encrypted);
    } catch {
      throw new BackupError("RESTORE_DOWNLOAD_FAILED");
    }
    const manifest = await decryptArchive(
      encrypted,
      join(directory, "payload"),
      archive,
      input.key,
    );
    // No database writes, or execution of an archive, before authenticated validation.
    try {
      await input.database.assertEmpty();
    } catch {
      throw new BackupError("RESTORE_TARGET_NOT_EMPTY");
    }
    try {
      await input.database.restore(archive);
    } catch {
      throw new BackupError("RESTORE_DATABASE_FAILED");
    }
    const evidence = await input.database.evidence();
    if (!sameEvidence(manifest, evidence))
      throw new BackupError("RESTORE_EVIDENCE_MISMATCH");
    return { createdAt: manifest.createdAt, evidence };
  });
}
