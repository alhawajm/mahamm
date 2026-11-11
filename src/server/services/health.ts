export interface HealthDatabase {
  check(): Promise<void>;
}
export type HealthStatus = Readonly<{ status: "ok" | "unavailable" }>;

/** Public readiness reveals connectivity only, never user or database details. */
export async function getHealth(
  database: HealthDatabase,
): Promise<HealthStatus> {
  try {
    await database.check();
    return { status: "ok" };
  } catch {
    return { status: "unavailable" };
  }
}
