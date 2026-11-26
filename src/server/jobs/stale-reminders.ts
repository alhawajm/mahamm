import type { Prisma } from "../../generated/prisma/client";
import { notificationDedupeKey } from "../../lib/notification-events";
import { todayInBusinessTz, workingDaysBetween } from "../../lib/time";
import { can } from "../auth/permissions";
import type { readReminderContext } from "../services/reminder-context";
import type { BusinessDay } from "./schedule";

type ReminderContext = Awaited<ReturnType<typeof readReminderContext>>;
const actorSelect = { id: true, role: true, active: true } as const;

/** Called inside the daily checkpoint transaction; a nudge is not task activity. */
export async function checkStale(
  transaction: Prisma.TransactionClient,
  { now, date }: BusinessDay,
  { thresholds, holidays }: ReminderContext,
  queuePush: boolean,
) {
  const tasks = await transaction.task.findMany({
    where: {
      acceptance: "ACCEPTED",
      status: "IN_PROGRESS",
      lastActivityAt: { lte: now },
      createdAt: { lte: now },
    },
    select: {
      id: true,
      ownerId: true,
      creatorId: true,
      requesterId: true,
      reviewerId: true,
      projectId: true,
      isPrivate: true,
      lastActivityAt: true,
      owner: { select: actorSelect },
      requester: { select: actorSelect },
    },
  });
  const nudges: Prisma.NotificationCreateManyInput[] = [];
  const requests: Prisma.NotificationCreateManyInput[] = [];
  for (const task of tasks) {
    const age = workingDaysBetween(
      todayInBusinessTz(task.lastActivityAt),
      date,
      holidays,
    );
    const period = task.lastActivityAt.toISOString();
    const notice = {
      taskId: task.id,
      projectId: task.projectId,
      actorId: null,
      data: { lastActivityAt: period },
      createdAt: now,
    };
    if (
      queuePush &&
      age >= thresholds.staleOwner &&
      can(task.owner, "task.read", task)
    ) {
      nudges.push({
        ...notice,
        type: "STALE_NUDGE",
        userId: task.ownerId,
        dedupeKey: notificationDedupeKey(
          "STALE_NUDGE",
          [task.id, period],
          task.ownerId,
        ),
        pushHeldAt: now,
      });
    }
    if (
      !task.isPrivate &&
      age >= thresholds.staleRequester &&
      can(task.requester, "task.read", task)
    ) {
      requests.push({
        ...notice,
        type: "STALE_REQUESTER",
        userId: task.requesterId,
        dedupeKey: notificationDedupeKey(
          "STALE_REQUESTER",
          [task.id, period],
          task.requesterId,
        ),
      });
    }
  }

  const inserted = nudges.length
    ? await transaction.notification.createManyAndReturn({
        data: nudges,
        skipDuplicates: true,
        select: { taskId: true },
      })
    : [];
  const nudged = new Set(inserted.map(({ taskId }) => taskId));
  const newlyNudged = tasks.filter(({ id }) => nudged.has(id));
  if (newlyNudged.length) {
    await transaction.activity.createMany({
      data: newlyNudged.map((task) => ({
        taskId: task.id,
        projectId: task.projectId,
        actorId: null,
        type: "STALE_NUDGED",
        data: { lastActivityAt: task.lastActivityAt.toISOString() },
        createdAt: now,
      })),
    });
  }
  const requestCount = requests.length
    ? (
        await transaction.notification.createMany({
          data: requests,
          skipDuplicates: true,
        })
      ).count
    : 0;
  // Scheduler/admin summaries must not reveal even counts of personal work.
  return {
    notices:
      requestCount + newlyNudged.filter(({ isPrivate }) => !isPrivate).length,
    waiting: 0,
    escalations: 0,
  };
}
