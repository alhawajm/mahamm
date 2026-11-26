import type { Prisma } from "../../generated/prisma/client";

export async function recordJobFailure(
  database: Pick<Prisma.TransactionClient, "jobRun">,
  job: string,
  runKey: string,
  now: Date,
): Promise<void> {
  // A failed attempt must never overwrite a successful concurrent execution.
  await database.jobRun.createMany({
    data: { job, runKey, startedAt: now, finishedAt: now, ok: false },
    skipDuplicates: true,
  });
}
