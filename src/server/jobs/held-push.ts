import type { Prisma } from "../../generated/prisma/client";
import { canDeliverHeldPush, isTimeOfDay } from "../../lib/quiet-hours";
import { matchesStalePeriod } from "../../lib/stale";
import { calendarDateFromStorage, deadlineInstant } from "../../lib/time";
import { can } from "../auth/permissions";
import { taskNotificationTypes } from "../notify";
import { visibleNotifications } from "../services/notifications";
import {
  taskTransaction,
  type TaskDatabase,
} from "../services/task-transaction";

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
  notice: {
    type: string;
    taskId: string | null;
    createdAt: Date;
    data: Prisma.JsonValue;
    task: {
      acceptance: string;
      status: string;
      ownerId: string;
      requesterId: string;
      dueDate: Date | null;
      dueTime: string | null;
    } | null;
  },
  now: Date,
) {
  const { task, taskId, type, data, createdAt } = notice;
  if (type === "ESCALATED" || type === "STALE_REQUESTER") return false;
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
): Promise<HeldPushDelivery | "retired" | null> {
  return taskTransaction(database, async (transaction) => {
    const notice = await transaction.notification.findUnique({
      where: { id: notificationId },
      select: {
        actorId: true,
        pushHeldAt: true,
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
            notificationPrefs: true,
            quietStart: true,
            quietEnd: true,
          },
        },
      },
    });
    if (!notice?.pushHeldAt || notice.pushHeldAt > now) return null;

    const { user } = notice;
    const eligible =
      !notice.readAt &&
      !notice.pushedAt &&
      user.active &&
      notice.actorId !== user.id &&
      !isPushDisabled(user.notificationPrefs, notice.type) &&
      (notice.type === "STALE_NUDGE"
        ? notice.actorId === null &&
          can(user, "task.read", notice.task ?? undefined) &&
          matchesStalePeriod(notice.task, user.id, notice.data)
        : !!(await transaction.notification.findFirst({
            where: {
              id: notificationId,
              type: { in: [...taskNotificationTypes] },
              AND: [visibleNotifications(user)],
            },
            select: { id: true },
          })) && (await reminderStillApplies(transaction, notice, now)));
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
    const claim = await transaction.jobRun.createMany({
      data: {
        job: "deliverHeldPush",
        runKey,
        startedAt: now,
        ...(eligible
          ? {}
          : { finishedAt: now, ok: true, details: { state: "retired" } }),
      },
      skipDuplicates: true,
    });
    await transaction.notification.update({
      where: { id: notificationId },
      data: { pushHeldAt: null },
    });
    if (!claim.count) return null;
    return eligible ? { notificationId, userId: user.id, runKey } : "retired";
  });
}

async function finishHeldPush(
  database: HeldPushDatabase,
  { notificationId, runKey, userId }: HeldPushDelivery,
  state: DeliveryState,
  now: Date,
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
      data: { finishedAt: now, ok: state !== "failed", details: { state } },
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
    where: { pushHeldAt: { lte: now } },
    orderBy: [{ pushHeldAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  for (const { id } of candidates) {
    let claim;
    try {
      claim = await claimHeldPush(database, id, options);
    } catch {
      totals.failed++;
      // A lost commit response can leave a durable run for the summary to count.
      if (!(await hasHeldPushRun(database, id))) totals.unrecordedFailures++;
      continue;
    }
    if (!claim) continue;
    if (claim === "retired") {
      totals.retired++;
      continue;
    }

    let state: DeliveryState;
    try {
      // Send only after the durable claim commits. Never retry an ambiguous send.
      state = await transport(claim);
    } catch {
      state = "failed";
    }
    try {
      await finishHeldPush(database, claim, state, now);
      totals[state]++;
    } catch {
      totals.failed++;
    }
  }
  return totals;
}
