import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import type { Clock } from "../../lib/clock";
import { declineReasonSchema } from "../../lib/inbox";
import {
  eventRequestBatchHref,
  eventRequestBatchNotificationType,
} from "../../lib/notification-summary";
import {
  dailyDigestNotificationHref,
  dailyDigestNotificationKeyPrefix,
  failureSummaryDataSchema,
  failureSummaryNotificationKeyPrefix,
  weeklySummaryNotificationDataSchema,
  type MarkNotificationsRead,
  type NotificationCursor,
  type NotificationFeed,
  type NotificationFeedItem,
  type TaskNotification,
} from "../../lib/notifications";
import { taskDateSchema } from "../../lib/tasks";
import { todayInBusinessTz } from "../../lib/time";
import {
  weeklySummaryHref,
  weeklySummaryNotificationPrefix,
  weeklySummaryNotificationType,
} from "../../lib/weekly-summary";
import { can, visibleTasksWhere, type Actor } from "../auth/permissions";
import {
  scheduledTaskNotificationTypes,
  taskNotificationTypes,
} from "../notify";
import { visibleEventRequestBatch } from "../notify/event-request-batch";
import {
  taskActor,
  taskInstant,
  taskTransaction,
  type TaskDatabase,
} from "./task-transaction";

const pageSize = 30;
const selection = {
  id: true,
  type: true,
  data: true,
  createdAt: true,
  readAt: true,
  actor: { select: { nameEn: true, nameAr: true, active: true } },
  task: {
    select: {
      id: true,
      title: true,
      acceptance: true,
      duplicateOfId: true,
    },
  },
} satisfies Prisma.NotificationSelect;
type Row = Prisma.NotificationGetPayload<{ select: typeof selection }>;
type NotificationVisibility = {
  reminderVersion?: 0 | 1 | 2;
  includeWeeklySummary?: boolean;
  includeEventRequestBatches?: boolean;
};

/** The badge, feed, and read mutations use the same current authorization. */
export function visibleNotifications(
  actor: Actor,
  {
    reminderVersion = 2,
    includeWeeklySummary = false,
    includeEventRequestBatches = false,
  }: NotificationVisibility = {},
): Prisma.NotificationWhereInput {
  const hiddenTypes =
    reminderVersion === 0
      ? [...scheduledTaskNotificationTypes]
      : reminderVersion === 1
        ? ["STALE_REQUESTER"]
        : [];
  return {
    userId: actor.id,
    ...(hiddenTypes.length ? { type: { notIn: hiddenTypes } } : {}),
    OR: [
      ...(includeEventRequestBatches
        ? [visibleEventRequestBatch(actor.id)]
        : []),
      ...(includeWeeklySummary && can(actor, "overview.read")
        ? [
            {
              type: weeklySummaryNotificationType,
              dedupeKey: { startsWith: weeklySummaryNotificationPrefix },
              taskId: null,
              projectId: null,
              actorId: null,
              emailedAt: null,
              pushHeldAt: null,
              pushedAt: null,
            },
          ]
        : []),
      ...(can(actor, "admin.manage")
        ? [
            {
              type: "JOB_FAILURE_SUMMARY",
              dedupeKey: { startsWith: failureSummaryNotificationKeyPrefix },
              taskId: null,
              projectId: null,
              actorId: null,
              emailedAt: null,
              pushedAt: null,
            },
          ]
        : []),
      {
        type: "DAILY_DIGEST",
        dedupeKey: { startsWith: dailyDigestNotificationKeyPrefix },
        taskId: null,
        projectId: null,
        actorId: null,
        emailedAt: null,
        pushedAt: null,
        data: { equals: {} },
      },
      {
        type: { in: [...taskNotificationTypes] },
        task: { is: visibleTasksWhere(actor) },
        OR: [
          {
            type: "REQUEST_RECEIVED",
            task: {
              is: {
                ownerId: actor.id,
                OR: [
                  { acceptance: "ACCEPTED" },
                  { acceptance: "PENDING", status: "TODO" },
                ],
              },
            },
          },
          { type: "REQUEST_ANSWERED", task: { is: { requesterId: actor.id } } },
          {
            type: {
              notIn: [
                "REQUEST_RECEIVED",
                "REQUEST_ANSWERED",
                ...scheduledTaskNotificationTypes,
              ],
            },
            task: { is: { acceptance: "ACCEPTED" } },
          },
          {
            actorId: null,
            task: { is: { isPrivate: false } },
            OR: [
              {
                type: "REQUEST_NO_RESPONSE",
                task: { is: { requesterId: actor.id } },
              },
              {
                type: { in: ["OVERDUE_REQUESTER", "STALE_REQUESTER"] },
                task: { is: { acceptance: "ACCEPTED", requesterId: actor.id } },
              },
              ...(can(actor, "overview.read")
                ? [
                    {
                      type: "ESCALATED",
                      task: { is: { acceptance: "ACCEPTED" as const } },
                    },
                  ]
                : []),
            ],
          },
        ],
      },
    ],
  };
}

const metadataSchema = z.object({
  action: z.string().optional(),
  requestCycle: z.number().int().nonnegative().optional(),
  dueDate: taskDateSchema.optional(),
  declineReason: declineReasonSchema.optional(),
});
const requestAnswers = {
  ACCEPT: "requestAccepted",
  DECLINE: "requestDeclined",
  MERGE: "requestMerged",
  ASK: "requestQuestion",
} as const;
const activityKinds = {
  DIRECT_ASSIGNED: "directAssigned",
  VERBAL_REQUEST_RECEIPT: "verbalReceipt",
  BLOCKED: "blocked",
  UNBLOCKED: "unblocked",
  REVIEW_REQUESTED: "reviewRequested",
  OVERDUE_REQUESTER: "overdueRequester",
  ESCALATED: "escalated",
  REQUEST_NO_RESPONSE: "requestNoResponse",
  STALE_REQUESTER: "staleRequester",
  TASK_DONE: "taskDone",
  MENTIONED: "mentioned",
  COMMENT: "comment",
} as const;
const typeSchema = z.enum(taskNotificationTypes);
const requestAnswerSchema = z.enum(["ACCEPT", "DECLINE", "MERGE", "ASK"]);

function notificationKind(
  type: z.infer<typeof typeSchema>,
  metadata: z.infer<typeof metadataSchema> | undefined,
): TaskNotification["kind"] {
  switch (type) {
    case "REQUEST_RECEIVED":
      return metadata?.requestCycle ? "requestReassigned" : "requestReceived";
    case "REQUEST_ANSWERED": {
      const answer = requestAnswerSchema.safeParse(metadata?.action);
      return answer.success ? requestAnswers[answer.data] : "requestAnswered";
    }
    case "REVIEW_RESULT":
      if (metadata?.action === "APPROVE") return "reviewApproved";
      if (metadata?.action === "RETURN") return "reviewReturned";
      return "reviewResult";
    default:
      return activityKinds[type];
  }
}

function notificationDto(
  row: Row,
  visibleMergeTargets: ReadonlySet<string>,
): NotificationFeedItem | null {
  const details = {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  };
  if (row.type === "DAILY_DIGEST")
    return {
      ...details,
      kind: "dailyDigest",
      href: dailyDigestNotificationHref,
    };
  if (row.type === eventRequestBatchNotificationType)
    return {
      ...details,
      kind: "eventRequestBatch",
      href: eventRequestBatchHref,
    };
  if (row.type === "JOB_FAILURE_SUMMARY") {
    const metadata = failureSummaryDataSchema.safeParse(row.data);
    return metadata.success
      ? {
          ...details,
          ...metadata.data,
          kind: "jobFailureSummary",
          href: "/settings/admin",
        }
      : null;
  }
  if (row.type === weeklySummaryNotificationType) {
    const metadata = weeklySummaryNotificationDataSchema.safeParse(row.data);
    return metadata.success
      ? {
          ...details,
          ...metadata.data,
          kind: "weeklySummary",
          href: weeklySummaryHref(metadata.data.weekStart),
        }
      : null;
  }
  if (!row.task) return null;
  const type = typeSchema.parse(row.type);
  const metadata = metadataSchema.safeParse(row.data).data;
  const kind = notificationKind(type, metadata);
  const task = row.task;
  const id = encodeURIComponent(task.id);
  let href = `/tasks/${id}`;
  if (
    kind === "requestMerged" &&
    task.duplicateOfId &&
    visibleMergeTargets.has(task.duplicateOfId)
  ) {
    href = `/tasks/${encodeURIComponent(task.duplicateOfId)}`;
  } else if (kind === "requestNoResponse" || task.acceptance !== "ACCEPTED") {
    const tab = type === "REQUEST_RECEIVED" ? "received" : "sent";
    href = `/inbox?tab=${tab}&task=${id}`;
  }
  const actor = row.actor;
  return {
    ...details,
    kind,
    actor:
      actor === null
        ? null
        : actor.active
          ? { nameEn: actor.nameEn, nameAr: actor.nameAr }
          : "FORMER_MEMBER",
    taskTitle: task.title,
    href,
    dueDate:
      kind === "requestAccepted" ||
      kind === "verbalReceipt" ||
      kind === "overdueRequester" ||
      kind === "escalated"
        ? (metadata?.dueDate ?? null)
        : null,
    declineReason:
      kind === "requestDeclined" ? (metadata?.declineReason ?? null) : null,
  };
}

export async function getNotifications(
  database: TaskDatabase,
  actor: Actor | null,
  clock: Clock,
  cursor?: NotificationCursor,
  visibility?: NotificationVisibility,
): Promise<NotificationFeed> {
  const today = todayInBusinessTz(taskInstant(clock));
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const visible = visibleNotifications(current, visibility);
    const instant = cursor ? new Date(cursor.createdAt) : null;
    const page =
      cursor && instant
        ? {
            OR: [
              { createdAt: { lt: instant } },
              { createdAt: instant, id: { lt: cursor.id } },
            ],
          }
        : {};
    const [rows, unreadCount] = await Promise.all([
      transaction.notification.findMany({
        where: { AND: [visible, page] },
        select: selection,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: pageSize + 1,
      }),
      transaction.notification.count({ where: { ...visible, readAt: null } }),
    ]);
    const displayed = rows.slice(0, pageSize);
    const mergeIds = [
      ...new Set(
        displayed.flatMap(({ task }) =>
          task?.duplicateOfId ? [task.duplicateOfId] : [],
        ),
      ),
    ];
    const targets = mergeIds.length
      ? await transaction.task.findMany({
          where: {
            AND: [
              visibleTasksWhere(current),
              { acceptance: "ACCEPTED", id: { in: mergeIds } },
            ],
          },
          select: { id: true },
        })
      : [];
    const visibleMergeTargets = new Set(targets.map(({ id }) => id));
    const groups: NotificationFeed["groups"] = { today: [], earlier: [] };
    for (const row of displayed) {
      const item = notificationDto(row, visibleMergeTargets);
      if (item) {
        const group =
          todayInBusinessTz(row.createdAt) === today ? "today" : "earlier";
        groups[group].push(item);
      }
    }
    const last = displayed.at(-1);
    return {
      unreadCount,
      groups,
      nextCursor:
        rows.length > pageSize && last
          ? `${last.createdAt.toISOString()}|${last.id}`
          : null,
    };
  });
}

export async function getUnreadNotifications(
  database: TaskDatabase,
  actor: Actor | null,
  visibility?: NotificationVisibility,
) {
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    return {
      unreadCount: await transaction.notification.count({
        where: { ...visibleNotifications(current, visibility), readAt: null },
      }),
    };
  });
}

export async function markNotificationsRead(
  database: TaskDatabase,
  actor: Actor | null,
  input: MarkNotificationsRead,
  clock: Clock,
  visibility?: NotificationVisibility,
) {
  const now = taskInstant(clock);
  return taskTransaction(database, async (transaction) => {
    const current = await taskActor(transaction, actor);
    const unread = {
      ...visibleNotifications(current, visibility),
      readAt: null,
    };
    await transaction.notification.updateMany({
      where: {
        ...unread,
        ...("id" in input ? { id: input.id } : { createdAt: { lte: now } }),
      },
      data: { readAt: now },
    });
    return {
      unreadCount: await transaction.notification.count({ where: unread }),
    };
  });
}
