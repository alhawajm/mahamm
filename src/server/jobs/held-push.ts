import type { Prisma } from "../../generated/prisma/client";
import { eventRequestBatchNotificationType } from "../../lib/notification-summary";
import { supportsTaskPush } from "../../lib/push-notice";
import { canDeliverHeldPush, isTimeOfDay } from "../../lib/quiet-hours";
import { matchesStalePeriod } from "../../lib/stale";
import { calendarDateFromStorage, deadlineInstant } from "../../lib/time";
import { can } from "../auth/permissions";
import { taskNotificationTypes } from "../notify";
import { visibleEventRequestBatch } from "../notify/event-request-batch";
import { visibleNotifications } from "../services/notifications";
import {
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";
import { dueSoonDeadline } from "./due-soon";

export type HeldPushDatabase = TaskDatabase &
  Pick<Prisma.TransactionClient, "jobRun" | "notification">;

export interface HeldPushDelivery {
  readonly notificationId: string;
  readonly userId: string;
  readonly runKey: string;
}

/** The adapter resolves current devices and access before constructing a payload. */
export type HeldPushTransport = (
  delivery: HeldPushDelivery,
) => Promise<"delivered" | "retired">;

interface HeldPushOptions {
  readonly now: Date;
  readonly date: string;
  readonly workingDay: boolean;
  readonly defaultQuietStart: string;
  readonly defaultQuietEnd: string;
  readonly transport?: HeldPushTransport;
}

type DeliveryState = "delivered" | "retired" | "failed";
const noticeSelection = {
  actorId: true,
  pushHeldAt: true,
  batchPushHeldAt: true,
  pushedAt: true,
  readAt: true,
  type: true,
  data: true,
  taskId: true,
  createdAt: true,
  task: {
    select: {
      id: true,
      acceptance: true,
      status: true,
      ownerId: true,
      creatorId: true,
      requesterId: true,
      reviewerId: true,
      isPrivate: true,
      lastActivityAt: true,
      dueDate: true,
      dueTime: true,
    },
  },
  user: {
    select: {
      id: true,
      active: true,
      role: true,
      locale: true,
      notificationPrefs: true,
      quietStart: true,
      quietEnd: true,
    },
  },
} satisfies Prisma.NotificationSelect;
type PushNotice = Prisma.NotificationGetPayload<{
  select: typeof noticeSelection;
}>;

export function readPushNotice(
  database: Pick<Prisma.TransactionClient, "notification">,
  notificationId: string,
) {
  return database.notification.findUnique({
    where: { id: notificationId },
    select: noticeSelection,
  });
}

function isPushDisabled(prefs: Prisma.JsonValue, type: string): boolean {
  if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) return false;
  const channels = prefs[type];
  return (
    !!channels &&
    typeof channels === "object" &&
    !Array.isArray(channels) &&
    channels.push === false
  );
}

function heldPushRunKey(notificationId: string) {
  return `heldPush:${notificationId}`;
}

async function reminderStillApplies(
  transaction: Prisma.TransactionClient,
  notice: PushNotice,
  now: Date,
) {
  const { task, taskId, type, data, createdAt } = notice;
  if (type === "REQUEST_RECEIVED")
    return task?.acceptance === "PENDING" && task.status === "TODO";
  if (type === "REVIEW_REQUESTED")
    return task?.status === "IN_REVIEW" && task.reviewerId === notice.user.id;
  if (type === "VERBAL_REQUEST_RECEIPT")
    return task?.requesterId === notice.user.id;
  if (type === "REQUEST_NO_RESPONSE") {
    return (
      !!taskId &&
      task?.acceptance === "PENDING" &&
      task.status === "TODO" &&
      !(await transaction.activity.findFirst({
        where: {
          taskId,
          type: "OWNER_CHANGED",
          data: { path: ["action"], equals: "REASSIGN" },
          createdAt: { gt: createdAt, lte: now },
        },
        select: { id: true },
      }))
    );
  }
  if (type === "OVERDUE_REQUESTER") {
    if (
      task?.acceptance !== "ACCEPTED" ||
      task.status === "DONE" ||
      task.status === "DROPPED" ||
      task.ownerId === task.requesterId ||
      !task.dueDate
    )
      return false;
    const dueDate = calendarDateFromStorage(task.dueDate);
    return (
      !!data &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      data.dueDate === dueDate &&
      deadlineInstant(dueDate, task.dueTime) < now
    );
  }
  return true;
}

/** Recheck authorization both before a durable claim and before provider send. */
export async function canSendHeldPush(
  transaction: Prisma.TransactionClient,
  notificationId: string,
  notice: PushNotice,
  now: Date,
) {
  const { user, task, type } = notice;
  const batch = type === eventRequestBatchNotificationType;
  if (
    !user.active ||
    notice.readAt ||
    notice.pushedAt ||
    notice.actorId === user.id ||
    isPushDisabled(user.notificationPrefs, batch ? "REQUEST_RECEIVED" : type)
  )
    return false;
  if (batch) {
    return !!(await transaction.notification.findFirst({
      where: { ...visibleEventRequestBatch(user.id), id: notificationId },
      select: { id: true },
    }));
  }
  if (!task || !supportsTaskPush(type) || !can(user, "task.read", task))
    return false;
  if (type === "STALE_NUDGE") {
    return (
      notice.actorId === null && matchesStalePeriod(task, user.id, notice.data)
    );
  }
  if (type === "DUE_SOON") {
    const payload = notice.data;
    return (
      notice.actorId === null &&
      task.ownerId === user.id &&
      task.acceptance === "ACCEPTED" &&
      task.status !== "DONE" &&
      task.status !== "DROPPED" &&
      !!payload &&
      typeof payload === "object" &&
      !Array.isArray(payload) &&
      typeof payload.deadline === "string" &&
      dueSoonDeadline(task.dueDate, task.dueTime, now) === payload.deadline
    );
  }
  return (
    !!(await transaction.notification.findFirst({
      where: {
        id: notificationId,
        type: { in: [...taskNotificationTypes] },
        AND: [visibleNotifications(user)],
      },
      select: { id: true },
    })) && (await reminderStillApplies(transaction, notice, now))
  );
}

async function hasHeldPushRun(
  database: HeldPushDatabase,
  notificationId: string,
) {
  try {
    return !!(await database.jobRun.findUnique({
      where: { runKey: heldPushRunKey(notificationId) },
      select: { id: true },
    }));
  } catch {
    return false;
  }
}

async function claimHeldPush(
  database: HeldPushDatabase,
  notificationId: string,
  { now, date, defaultQuietStart, defaultQuietEnd }: HeldPushOptions,
): Promise<{
  delivery: HeldPushDelivery | null;
  privateNotice: boolean;
} | null> {
  return taskTransaction(database, async (transaction) => {
    const notice = await readPushNotice(transaction, notificationId);
    if (!notice) return null;
    const batch = notice.type === eventRequestBatchNotificationType;
    const heldAt = batch ? notice.batchPushHeldAt : notice.pushHeldAt;
    if (!heldAt || heldAt > now) return null;

    const { user } = notice;
    const eligible = await canSendHeldPush(
      transaction,
      notificationId,
      notice,
      now,
    );
    if (eligible) {
      const quietStart = isTimeOfDay(user.quietStart)
        ? user.quietStart
        : defaultQuietStart;
      const quietEnd = isTimeOfDay(user.quietEnd)
        ? user.quietEnd
        : defaultQuietEnd;
      if (!canDeliverHeldPush(date, now, quietStart, quietEnd)) return null;
    }

    const runKey = heldPushRunKey(notificationId);
    const privateNotice = notice.task?.isPrivate === true;
    const privacy = privateNotice ? { private: true } : {};
    const claim = await transaction.jobRun.createMany({
      data: {
        job: "deliverHeldPush",
        runKey,
        startedAt: now,
        details: eligible ? privacy : { ...privacy, state: "retired" },
        ...(eligible ? {} : { finishedAt: now, ok: true }),
      },
      skipDuplicates: true,
    });
    await transaction.notification.update({
      where: { id: notificationId },
      data: batch ? { batchPushHeldAt: null } : { pushHeldAt: null },
    });
    if (!claim.count) return null;
    return {
      delivery: eligible ? { notificationId, userId: user.id, runKey } : null,
      privateNotice,
    };
  });
}

async function finishHeldPush(
  database: HeldPushDatabase,
  { notificationId, runKey, userId }: HeldPushDelivery,
  state: DeliveryState,
  now: Date,
  privateNotice: boolean,
) {
  await taskTransaction(database, async (transaction) => {
    if (state === "delivered") {
      await transaction.notification.updateMany({
        where: { id: notificationId, userId, pushedAt: null },
        data: { pushedAt: now },
      });
    }
    await transaction.jobRun.update({
      where: { runKey },
      data: {
        finishedAt: now,
        ok: state !== "failed",
        details: privateNotice ? { state, private: true } : { state },
      },
    });
  });
}

export async function deliverHeldPush(
  database: HeldPushDatabase,
  options: HeldPushOptions,
) {
  const totals = { delivered: 0, retired: 0, failed: 0, unrecordedFailures: 0 };
  const { now, transport, workingDay } = options;
  if (!workingDay || !transport) return totals;

  const candidates = await database.notification.findMany({
    where: {
      OR: [
        { pushHeldAt: { lte: now } },
        {
          type: eventRequestBatchNotificationType,
          batchPushHeldAt: { lte: now },
        },
      ],
    },
    select: {
      id: true,
      pushHeldAt: true,
      batchPushHeldAt: true,
      task: { select: { isPrivate: true } },
    },
  });
  // Both queue lanes are filtered to notices with a due hold timestamp.
  candidates.sort((a, b) => {
    const first = Number(a.pushHeldAt ?? a.batchPushHeldAt);
    const second = Number(b.pushHeldAt ?? b.batchPushHeldAt);
    return first - second || a.id.localeCompare(b.id, "en");
  });
  for (const { id, task } of candidates) {
    let claim;
    try {
      claim = await claimHeldPush(database, id, options);
    } catch {
      if (task?.isPrivate) continue;
      totals.failed++;
      // A lost commit response can leave a durable run for the summary to count.
      if (!(await hasHeldPushRun(database, id))) totals.unrecordedFailures++;
      continue;
    }
    if (!claim) continue;
    const { delivery, privateNotice } = claim;
    if (!delivery) {
      if (!privateNotice) totals.retired++;
      continue;
    }

    let state: DeliveryState;
    try {
      // Send only after the durable claim commits. Never retry an ambiguous send.
      state = await transport(delivery);
    } catch {
      state = "failed";
    }
    try {
      await finishHeldPush(database, delivery, state, now, privateNotice);
      if (!privateNotice) totals[state]++;
    } catch {
      if (!privateNotice) totals.failed++;
    }
  }
  return totals;
}
