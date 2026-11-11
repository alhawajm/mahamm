import { BackupError, encryptionKey } from "./backup-format.ts";
import { postgresRestoreDatabase, s3BackupStore } from "./backup-runtime.ts";
import { restoreTarget, runRestore } from "./restore-backup.ts";

async function main() {
  if (process.argv.length !== 3)
    throw new BackupError("RESTORE_ARGUMENTS_INVALID");
  const target = restoreTarget(process.env.RESTORE_DATABASE_URL);
  const key = encryptionKey(process.env.BACKUP_ENCRYPTION_KEY);
  const storage = s3BackupStore(process.env);
  try {
    const result = await runRestore({
      objectKey: process.argv[2],
      key,
      store: storage.store,
      database: postgresRestoreDatabase(target.href),
    });
    console.log(JSON.stringify({ ok: true, ...result }));
  } finally {
    key.fill(0);
    storage.close();
  }
}

main().catch((error) => {
  console.error(
    JSON.stringify({
      ok: false,
      code: error instanceof BackupError ? error.message : "RESTORE_FAILED",
    }),
  );
  process.exitCode = 1;
});
