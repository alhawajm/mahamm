import { systemClock } from "../src/lib/clock.ts";
import { BackupError, encryptionKey } from "./backup-format.ts";
import { postgresBackupDatabase, s3BackupStore } from "./backup-runtime.ts";
import { runBackup } from "./backup.ts";

async function main() {
  if (process.argv.length !== 2)
    throw new BackupError("BACKUP_ARGUMENTS_INVALID");
  const key = encryptionKey(process.env.BACKUP_ENCRYPTION_KEY);
  const databaseUrl = process.env.BACKUP_DATABASE_URL;
  if (!databaseUrl) throw new BackupError("BACKUP_DATABASE_CONFIG_INVALID");
  const database = postgresBackupDatabase(databaseUrl);
  const storage = s3BackupStore(process.env);
  try {
    const result = await runBackup({
      database,
      store: storage.store,
      key,
      now: systemClock.now(),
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
      code: error instanceof BackupError ? error.message : "BACKUP_FAILED",
    }),
  );
  process.exitCode = 1;
});
