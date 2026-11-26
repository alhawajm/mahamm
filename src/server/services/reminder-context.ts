import type { Prisma } from "../../generated/prisma/client";
import {
  calendarDateFromStorage,
  calendarDateToStorage,
  todayInBusinessTz,
} from "../../lib/time";

const reminderSettings = {
  inboxReceiver: "inbox.remindReceiverAfterWD",
  inboxRequester: "inbox.notifyRequesterAfterWD",
  review: "review.remindReviewerAfterWD",
  overdueRequester: "overdue.notifyRequesterAfterWD",
  overdueEscalation: "overdue.escalateAfterWD",
  staleOwner: "stale.nudgeOwnerAfterWD",
  staleRequester: "stale.notifyRequesterAfterWD",
} as const;

export async function readReminderContext(
  transaction: Prisma.TransactionClient,
  today: string,
) {
  const [rows, holidays] = await Promise.all([
    transaction.setting.findMany({
      where: { key: { in: Object.values(reminderSettings) } },
      select: { key: true, value: true },
    }),
    transaction.holiday.findMany({
      where: { date: { lte: calendarDateToStorage(today) } },
      select: { date: true },
    }),
  ]);
  const settings = new Map(rows.map(({ key, value }) => [key, value]));
  function threshold(name: keyof typeof reminderSettings, fallback: number) {
    const value = settings.get(reminderSettings[name]);
    return typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= 0
      ? value
      : fallback;
  }
  return {
    thresholds: {
      inboxReceiver: threshold("inboxReceiver", 1),
      inboxRequester: threshold("inboxRequester", 2),
      review: threshold("review", 1),
      overdueRequester: threshold("overdueRequester", 2),
      overdueEscalation: threshold("overdueEscalation", 5),
      staleOwner: threshold("staleOwner", 3),
      staleRequester: threshold("staleRequester", 5),
    },
    holidays: new Set(
      holidays.map(({ date }) => calendarDateFromStorage(date)),
    ),
  };
}

/** Look up only the events that started the current Inbox/review wait. */
export async function readHandoffDates(
  transaction: Prisma.TransactionClient,
  {
    pending,
    review,
  }: { pending: readonly string[]; review: readonly string[] },
  now: Date,
): Promise<Map<string, string>> {
  const dates = new Map<string, string>();
  if (!pending.length && !review.length) return dates;

  const events = await transaction.activity.groupBy({
    by: ["taskId"],
    where: {
      createdAt: { lte: now },
      OR: [
        {
          taskId: { in: [...pending] },
          type: "OWNER_CHANGED",
          data: { path: ["action"], equals: "REASSIGN" },
        },
        {
          taskId: { in: [...review] },
          type: "STATUS_CHANGED",
          data: { path: ["to"], equals: "IN_REVIEW" },
        },
      ],
    },
    _max: { createdAt: true },
  });
  for (const { taskId, _max } of events) {
    if (taskId && _max.createdAt) {
      dates.set(taskId, todayInBusinessTz(_max.createdAt));
    }
  }
  return dates;
}
