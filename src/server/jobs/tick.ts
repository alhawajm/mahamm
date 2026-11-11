import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";

export type JobsDatabase = Pick<Prisma.TransactionClient, "jobRun">;
export interface TickResult {
  readonly job: "heartbeat";
  readonly runKey: string;
  readonly recorded: boolean;
}

const intervalMilliseconds = 5 * 60 * 1000;

/** P0-08 runs only the real scheduler heartbeat; rule jobs arrive separately. */
export async function tick(
  database: JobsDatabase,
  clock: Clock,
): Promise<TickResult> {
  const instant = clock.now();
  if (!(instant instanceof Date) || !Number.isFinite(instant.getTime()))
    throw new RangeError("A scheduler tick requires a valid clock instant.");
  const bucket = new Date(
    Math.floor(instant.getTime() / intervalMilliseconds) * intervalMilliseconds,
  );
  const runKey = `heartbeat:${bucket.toISOString()}`;
  // One atomic insert is the heartbeat itself. ON CONFLICT preserves a previous
  // run, including its timestamps, even when two cron processes overlap.
  const result = await database.jobRun.createMany({
    data: [
      {
        job: "heartbeat",
        runKey,
        startedAt: instant,
        finishedAt: instant,
        ok: true,
      },
    ],
    skipDuplicates: true,
  });
  return { job: "heartbeat", runKey, recorded: result.count === 1 };
}
