import type { Prisma } from "../../generated/prisma/client";
import {
  failureSummaryDataSchema,
  failureSummaryNotificationKeyPrefix,
} from "../../lib/notifications";
import { isRaedatWorkEmail } from "../../lib/personal-invitations";
import { can } from "../auth/permissions";
import { renderFailureSummaryEmail } from "../notify/email-templates";
import type { MailRuntime } from "../notify/mail-runtime";
import {
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";
import { failureSummaryJob } from "./failure-summary";

type EmailDatabase = TaskDatabase &
  Pick<Prisma.TransactionClient, "notification">;

const pendingSummary = {
  type: "JOB_FAILURE_SUMMARY",
  taskId: null,
  projectId: null,
  actorId: null,
  emailedAt: null,
  pushedAt: null,
  readAt: null,
  dedupeKey: { startsWith: failureSummaryNotificationKeyPrefix },
  user: { role: "ADMIN", active: true },
} as const satisfies Prisma.NotificationWhereInput;

async function claimEmail(
  database: EmailDatabase,
  id: string,
  date: string,
  now: Date,
) {
  return taskTransaction(database, async (transaction) => {
    const notice = await transaction.notification.findFirst({
      where: { id, ...pendingSummary },
      select: {
        data: true,
        dedupeKey: true,
        user: {
          select: {
            id: true,
            role: true,
            active: true,
            email: true,
            locale: true,
          },
        },
      },
    });
    const data = failureSummaryDataSchema.safeParse(notice?.data);
    if (
      !notice ||
      !data.success ||
      data.data.date !== date ||
      notice.dedupeKey !==
        `${failureSummaryNotificationKeyPrefix}${notice.user.id}:${date}` ||
      !can(notice.user, "admin.manage") ||
      !isRaedatWorkEmail(notice.user.email)
    )
      return null;

    const runKey = `failure-summary:email:${notice.user.id}:${date}`;
    const claim = await transaction.jobRun.createMany({
      data: { job: failureSummaryJob, runKey, startedAt: now },
      skipDuplicates: true,
    });
    return claim.count ? { runKey, data: data.data, user: notice.user } : null;
  });
}

/** Graph acceptance hides the tray fallback. Uncertain sends remain in Mahamm. */
export async function deliverFailureSummaryEmails(
  database: EmailDatabase,
  date: string,
  now: Date,
  runtime: MailRuntime,
) {
  const notices = await database.notification.findMany({
    where: { ...pendingSummary, data: { path: ["date"], equals: date } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  const totals = { accepted: 0, fallback: 0 };
  for (const { id } of notices) {
    const claim = await claimEmail(database, id, date, now);
    if (!claim) continue;
    let accepted = false;
    try {
      const result = await runtime.mailer.send({
        to: claim.user.email,
        ...renderFailureSummaryEmail({
          locale: claim.user.locale,
          appOrigin: runtime.appOrigin,
          ...claim.data,
        }),
      });
      accepted = result.status === "accepted";
    } catch {
      // Keep the tray entry and never retry a possibly accepted message.
    }
    await taskTransaction(database, async (transaction) => {
      await transaction.jobRun.update({
        where: { runKey: claim.runKey },
        data: { ok: accepted, finishedAt: now },
      });
      if (accepted)
        await transaction.notification.updateMany({
          where: { id, emailedAt: null },
          data: { emailedAt: now },
        });
    });
    if (accepted) totals.accepted++;
    else totals.fallback++;
  }
  return totals;
}
