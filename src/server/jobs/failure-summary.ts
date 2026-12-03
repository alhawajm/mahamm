import type { Clock } from "../../lib/clock";
import { failureSummaryNotificationKeyPrefix } from "../../lib/notifications";
import {
  addCalendarDays,
  deadlineInstant,
  todayInBusinessTz,
} from "../../lib/time";
import { can } from "../auth/permissions";
import {
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";
import { morningReminderJobs } from "./morning-reminders";
import { recurrenceJob } from "./recurrence";
import { weeklyRolloverJob } from "./weekly-rollover";
import { weeklySummaryJob } from "./weekly-summary";

export const failureSummaryJob = "failureSummary";

export interface FailureSummaryResult {
  readonly date: string;
  readonly failedRuns: number;
  readonly affectedJobs: number;
  readonly notified: number;
}

/** Summarize the previous Bahrain calendar day without copying job diagnostics. */
export async function runFailureSummary(
  database: TaskDatabase,
  clock: Clock,
): Promise<FailureSummaryResult> {
  const now = taskInstant(clock);
  const today = todayInBusinessTz(now);
  const date = addCalendarDays(today, -1);
  const period = {
    gte: deadlineInstant(date, "00:00"),
    lt: deadlineInstant(today, "00:00"),
  };
  return taskTransaction(database, async (transaction) => {
    const runs = await transaction.jobRun.findMany({
      where: {
        job: { not: failureSummaryJob },
        OR: [
          { ok: false, finishedAt: period },
          { ok: false, finishedAt: null, startedAt: period },
          { job: "deliverHeldPush", ok: null, startedAt: period },
          {
            job: {
              in: [
                "digest",
                ...morningReminderJobs,
                weeklyRolloverJob,
                weeklySummaryJob,
                recurrenceJob,
              ],
            },
            ok: true,
            startedAt: period,
            details: { path: ["recoveredFromFailure"], equals: true },
          },
        ],
      },
      select: { job: true, details: true },
    });
    const failures = runs.filter(
      ({ job, details }) =>
        job !== "deliverHeldPush" ||
        typeof details !== "object" ||
        details === null ||
        Array.isArray(details) ||
        details.private !== true,
    );
    const result = {
      date,
      failedRuns: failures.length,
      affectedJobs: new Set(failures.map(({ job }) => job)).size,
      notified: 0,
    };
    if (!failures.length) return result;

    const admins = await transaction.user.findMany({
      where: { active: true, role: "ADMIN" },
      select: { id: true, role: true, active: true },
      orderBy: { id: "asc" },
    });
    for (const admin of admins) {
      if (!can(admin, "admin.manage")) continue;
      const runKey = `${failureSummaryNotificationKeyPrefix}${admin.id}:${date}`;
      const claim = await transaction.jobRun.createMany({
        data: [
          {
            job: failureSummaryJob,
            runKey,
            startedAt: now,
            finishedAt: now,
            ok: true,
          },
        ],
        skipDuplicates: true,
      });
      if (!claim.count) continue;
      const notice = await transaction.notification.createMany({
        data: [
          {
            userId: admin.id,
            type: "JOB_FAILURE_SUMMARY",
            dedupeKey: runKey,
            data: {
              date,
              failedRuns: result.failedRuns,
              affectedJobs: result.affectedJobs,
            },
            createdAt: now,
          },
        ],
        skipDuplicates: true,
      });
      result.notified += notice.count;
    }
    return result;
  });
}
