import type { Prisma } from "../../generated/prisma/client";

export type HealthDatabase = Pick<Prisma.TransactionClient, "$queryRaw">;
export type HealthStatus = Readonly<{ status: "ok" | "unavailable" }>;

/** Public readiness reveals connectivity only, never user or database details. */
export async function getHealth(
  database: HealthDatabase,
): Promise<HealthStatus> {
  try {
    await database.$queryRaw`SELECT 1`;
    return { status: "ok" };
  } catch {
    return { status: "unavailable" };
  }
}
