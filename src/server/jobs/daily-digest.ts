import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import { fixedClock, type Clock } from "../../lib/clock";
import {
  calendarDateFromStorage,
  deadlineInstant,
  isWorkingDay,
  todayInBusinessTz,
} from "../../lib/time";
import { renderDailyDigest } from "../notify/email-templates";
import type { MailSendResult } from "../notify/graph-mailer";
import type { MailRuntime } from "../notify/mail-runtime";
import { getDigestContent } from "../services/digest-content";
import {
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";

type DigestDatabase = TaskDatabase &
  Pick<Prisma.TransactionClient, "holiday" | "user" | "jobRun">;
type DigestOutcome =
  | MailSendResult
  | { status: "empty" }
  | {
      status: "retryable";
      code: "CONTENT_UNAVAILABLE";
      retryAfterMs?: undefined;
    };

const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const retry = z.object({
  state: z.literal("retryable"),
  retryAt: z.iso.datetime(),
});
const schedulerInterval = 5 * 60 * 1000;
const recipientSelection = {
  id: true,
  locale: true,
  role: true,
  active: true,
  email: true,
  digestTime: true,
} as const;

async function claim(
  database: TaskDatabase,
  recipientId: string,
  runKey: string,
  date: string,
  now: Date,
) {
  return taskTransaction(database, async (transaction) => {
    const recipient = await transaction.user.findFirst({
      where: { id: recipientId, active: true, digestEnabled: true },
      select: recipientSelection,
    });
    if (
      !recipient ||
      !time.test(recipient.digestTime) ||
      deadlineInstant(date, recipient.digestTime) > now
    )
      return null;

    const data = {
      startedAt: now,
      finishedAt: null,
      ok: null,
      details: { state: "claimed" },
    };
    const inserted = await transaction.jobRun.createMany({
      data: [{ job: "digest", runKey, ...data }],
      skipDuplicates: true,
    });
    if (inserted.count) return recipient;

    const prior = await transaction.jobRun.findUnique({
      where: { runKey },
      select: { ok: true, finishedAt: true, details: true },
    });
    const details = retry.safeParse(prior?.details);
    if (
      !prior?.finishedAt ||
      prior.ok !== false ||
      !details.success ||
      Date.parse(details.data.retryAt) > now.getTime()
    )
      return null;
    const changed = await transaction.jobRun.updateMany({
      where: { runKey, ok: false, finishedAt: prior.finishedAt },
      data,
    });
    return changed.count ? recipient : null;
  });
}

async function finish(
  database: TaskDatabase,
  runKey: string,
  userId: string,
  now: Date,
  outcome: DigestOutcome,
) {
  const ok = outcome.status === "accepted" || outcome.status === "empty";
  const code = "code" in outcome ? { code: outcome.code } : {};
  const timing =
    outcome.status === "retryable"
      ? {
          retryAt: new Date(
            now.getTime() +
              Math.max(outcome.retryAfterMs ?? 0, schedulerInterval),
          ).toISOString(),
        }
      : {};

  await taskTransaction(database, async (transaction) => {
    if (outcome.status === "accepted") {
      await transaction.notification.createMany({
        data: [
          {
            userId,
            type: "DAILY_DIGEST",
            dedupeKey: runKey,
            createdAt: now,
            emailedAt: now,
          },
        ],
        skipDuplicates: true,
      });
    }
    await transaction.jobRun.update({
      where: { runKey },
      data: {
        finishedAt: now,
        ok,
        details: { state: outcome.status, ...code, ...timing },
      },
    });
  });
}

/** Claims precede delivery. Only definite pre-send or throttled failures may be retried. */
export async function runDailyDigest(
  database: DigestDatabase,
  clock: Clock,
  delivery: MailRuntime,
) {
  const now = taskInstant(clock);
  const date = todayInBusinessTz(now);
  const holidays = await database.holiday.findMany({ select: { date: true } });
  const workingDay = isWorkingDay(
    date,
    new Set(holidays.map(({ date }) => calendarDateFromStorage(date))),
  );
  const totals = {
    accepted: 0,
    empty: 0,
    retryable: 0,
    rejected: 0,
    unknown: 0,
  };
  if (!workingDay) return { date, workingDay, ...totals };

  const eligible = await database.user.findMany({
    where: { active: true, digestEnabled: true },
    select: { id: true, digestTime: true },
    orderBy: { id: "asc" },
  });
  const instant = fixedClock(now);
  for (const { id, digestTime } of eligible) {
    if (!time.test(digestTime) || deadlineInstant(date, digestTime) > now)
      continue;
    const runKey = `digest:${id}:${date}`;
    const recipient = await claim(database, id, runKey, date, now);
    if (!recipient) continue;

    let outcome: DigestOutcome;
    let message: ReturnType<typeof renderDailyDigest> | null;
    try {
      const content = await getDigestContent(database, recipient, instant);
      message = content.sections.length
        ? renderDailyDigest({
            ...content,
            locale: recipient.locale,
            appOrigin: delivery.appOrigin,
          })
        : null;
    } catch {
      await finish(database, runKey, id, taskInstant(clock), {
        status: "retryable",
        code: "CONTENT_UNAVAILABLE",
      });
      totals.retryable++;
      continue;
    }
    try {
      outcome = message
        ? await delivery.mailer.send({ to: recipient.email, ...message })
        : { status: "empty" };
    } catch {
      outcome = { status: "unknown", code: "ACCEPTANCE_UNKNOWN" };
    }
    await finish(database, runKey, id, taskInstant(clock), outcome);
    totals[outcome.status]++;
  }
  return { date, workingDay, ...totals };
}
