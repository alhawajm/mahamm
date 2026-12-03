import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import { fixedClock, type Clock } from "../../lib/clock";
import { recurrenceRunWindow } from "../../lib/recurrence-calendar";
import type { AttachmentStorage } from "../attachments/storage";
import type { MailRuntime } from "../notify/mail-runtime";
import { taskInstant } from "../services/task-transaction";
import { runDailyDigest } from "./daily-digest";
import { dueSoonJob, queueDueSoon } from "./due-soon";
import { deliverFailureSummaryEmails } from "./failure-email";
import { failureSummaryJob, runFailureSummary } from "./failure-summary";
import { deliverHeldPush, type HeldPushTransport } from "./held-push";
import { recordJobFailure } from "./job-failure";
import {
  morningReminderJobs,
  morningReminderKey,
  runMorningReminder,
} from "./morning-reminders";
import { recurrenceJob, runRecurrence } from "./recurrence";
import { readJobSchedule } from "./schedule";
import {
  runWeeklyRollover,
  weeklyRolloverJob,
  weeklyRolloverWindow,
} from "./weekly-rollover";
import {
  runWeeklySummary,
  weeklySummaryJob,
  weeklySummaryWindow,
} from "./weekly-summary";

export type JobsDatabase = Pick<Prisma.TransactionClient, "jobRun">;
export interface TickResult {
  readonly job: "heartbeat";
  readonly runKey: string;
  readonly recorded: boolean;
}

const intervalMilliseconds = 5 * 60 * 1000;

/** Record the five-minute heartbeat even when no rule job is due. */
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

type SchedulerDatabase = Pick<
  PrismaClient,
  "$transaction" | "holiday" | "setting" | "user" | "notification" | "jobRun"
>;

export async function runJobsTick(
  database: SchedulerDatabase,
  clock: Clock,
  {
    push,
    mail,
    attachmentStorage,
    pushSetupFailed = false,
  }: {
    push?: HeldPushTransport;
    mail?: MailRuntime | null;
    attachmentStorage?: AttachmentStorage | null;
    pushSetupFailed?: boolean;
  } = {},
) {
  const now = taskInstant(clock);
  const snapshot = fixedClock(now);
  const heartbeat = await tick(database, snapshot);
  const failures: string[] = [];
  async function noteFailure(
    job: string,
    runKey = `${job}:${heartbeat.runKey}`,
  ) {
    await recordJobFailure(database, job, runKey, now);
    failures.push(job);
  }
  async function run<T>(
    job: string,
    operation: () => Promise<T>,
    runKey?: string,
  ) {
    try {
      return await operation();
    } catch {
      await noteFailure(job, runKey);
      return null;
    }
  }

  if (pushSetupFailed) await noteFailure("pushConfiguration");
  const rolloverWindow = weeklyRolloverWindow(now);
  const rollover = rolloverWindow
    ? await run(
        weeklyRolloverJob,
        () => runWeeklyRollover(database, rolloverWindow),
        rolloverWindow.runKey,
      )
    : null;
  const recurrenceWindow = recurrenceRunWindow(now);
  const recurrence = recurrenceWindow
    ? await run(
        recurrenceJob,
        () => runRecurrence(database, recurrenceWindow),
        recurrenceWindow.runKey,
      )
    : null;
  const day = await run("schedule", () => readJobSchedule(database, snapshot));
  const reminders = [];
  if (day) {
    for (const job of morningReminderJobs) {
      const result = await run(
        job,
        () => runMorningReminder(database, job, day, { queuePush: !!push }),
        morningReminderKey(job, day.date),
      );
      if (result) reminders.push({ job, ...result });
    }
  }
  const digest =
    day && (await run("digest", () => runDailyDigest(database, snapshot, day)));
  const summaryWindow = weeklySummaryWindow(now);
  const weeklySummary = await run(
    weeklySummaryJob,
    () => runWeeklySummary(database, summaryWindow),
    summaryWindow.runKey,
  );
  if (day && push) await run(dueSoonJob, () => queueDueSoon(database, day));
  const heldPush =
    day &&
    (await run("deliverHeldPush", () =>
      deliverHeldPush(database, { ...day, transport: push }),
    ));
  if (heldPush?.unrecordedFailures) await noteFailure("deliverHeldPush");
  const attachmentCleanup = attachmentStorage
    ? await run("attachmentCleanup", async () => {
        const { cleanupAttachmentObjects } =
          await import("../services/attachments");
        return cleanupAttachmentObjects(database, attachmentStorage, snapshot);
      })
    : null;
  if (attachmentCleanup?.failed) await noteFailure("attachmentCleanup");
  const failureSummary = await run(failureSummaryJob, () =>
    runFailureSummary(database, snapshot),
  );
  const failureEmail =
    mail && failureSummary
      ? await run(failureSummaryJob, () =>
          deliverFailureSummaryEmails(database, failureSummary.date, now, mail),
        )
      : null;
  return {
    ...heartbeat,
    rollover,
    recurrence,
    reminders,
    digest,
    weeklySummary,
    heldPush,
    ...(attachmentStorage && { attachmentCleanup }),
    failureSummary,
    failureEmail,
    failures,
  };
}
