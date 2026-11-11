import "server-only";
import { Pool } from "pg";
import type { HealthDatabase } from "./services/health";

export interface ManagedHealthDatabase extends HealthDatabase {
  close(): Promise<void>;
}

/** Health deadlines must never change authentication's shared database pool. */
export function createHealthDatabase(
  connectionString: string,
): ManagedHealthDatabase {
  if (!connectionString.trim()) throw new Error("DATABASE_URL is required.");
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5_000,
    query_timeout: 5_000,
  });
  // pg removes failed idle clients before emitting this event. Do not expose a
  // provider diagnostic; subsequent checks may establish a fresh connection.
  pool.on("error", () => undefined);
  return {
    async check() {
      await pool.query("SELECT 1");
    },
    close: () => pool.end(),
  };
}

const globalForHealth = globalThis as unknown as {
  mahammHealthDatabase?: ManagedHealthDatabase;
};

/** One lazy, dedicated pool per process; fresh builds need no credentials. */
export function getHealthDatabase(): HealthDatabase {
  return (globalForHealth.mahammHealthDatabase ??= createHealthDatabase(
    process.env.DATABASE_URL ?? "",
  ));
}
