import { performance } from "node:perf_hooks";
import { version } from "../../../package.json";
import type { Prisma } from "../../generated/prisma/client";
import {
  adminSystemSchema,
  scheduledSystemJobs,
  type AdminSystem,
} from "../../lib/admin-system";
import type { Actor } from "../auth/permissions";
import { adminTransaction } from "./admin-settings";
import type { TaskDatabase } from "./task-transaction";

const processStartedAt = new Date(performance.timeOrigin).toISOString();
const runFields = {
  id: true,
  job: true,
  startedAt: true,
  finishedAt: true,
  ok: true,
} satisfies Prisma.JobRunSelect;
const newestFirst = [
  { startedAt: "desc" },
  { id: "desc" },
] satisfies Prisma.JobRunOrderByWithRelationInput[];

export function getAdminSystem(
  database: TaskDatabase,
  actor: Actor | null,
  includeWeeklySummary = true,
): Promise<AdminSystem> {
  return adminTransaction(database, actor, async (transaction) => {
    const heartbeat = await transaction.jobRun.findFirst({
      where: { job: "heartbeat" },
      orderBy: newestFirst,
      select: runFields,
    });
    const recent = await transaction.jobRun.findMany({
      where: {
        job: {
          in: scheduledSystemJobs.filter(
            (job) => includeWeeklySummary || job !== "weeklySummary",
          ),
        },
      },
      orderBy: newestFirst,
      take: 49,
      select: runFields,
    });
    const revision = adminSystemSchema.shape.revision.safeParse(
      process.env.RAILWAY_GIT_COMMIT_SHA,
    );
    return adminSystemSchema.parse({
      version,
      revision: revision.success ? revision.data : null,
      startedAt: processStartedAt,
      database: "ok",
      runs: (heartbeat ? [heartbeat, ...recent] : recent).map((run) => ({
        id: run.id,
        job: run.job,
        startedAt: run.startedAt.toISOString(),
        finishedAt: run.finishedAt?.toISOString() ?? null,
        status: run.ok === null ? "running" : run.ok ? "succeeded" : "failed",
      })),
    });
  });
}
