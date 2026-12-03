import type {
  DeclineReason,
  Prisma,
  Task,
} from "../../generated/prisma/client";
import {
  commentNoticeRecipients,
  notificationDedupeKey,
} from "../../lib/notification-events";
import { supportsTaskPush } from "../../lib/push-notice";
import { can, type Actor } from "../auth/permissions";

export { notifyEventRequestBatch } from "./event-request-batch";

type RequestAnswer =
  | { action: "ACCEPT"; dueDate: string }
  | { action: "DECLINE"; declineReason: DeclineReason }
  | { action: "MERGE" }
  | { action: "ASK"; commentId: string };
type ReviewResult =
  { action: "APPROVE" } | { action: "RETURN"; commentId: string };

type NotificationData = {
  REQUEST_RECEIVED: { requestCycle: number };
  REQUEST_ANSWERED: RequestAnswer & { requestCycle: number };
  DIRECT_ASSIGNED: Record<string, never>;
  VERBAL_REQUEST_RECEIPT: { dueDate: string };
  BLOCKED: { blockCycle: number };
  UNBLOCKED: { blockCycle: number };
  REVIEW_REQUESTED: Record<string, never>;
  REVIEW_RESULT: ReviewResult;
  TASK_DONE: Record<string, never>;
  MENTIONED: { commentId: string };
  COMMENT: { commentId: string };
};

const taskActivityNotificationTypes = [
  "REQUEST_RECEIVED",
  "REQUEST_ANSWERED",
  "DIRECT_ASSIGNED",
  "VERBAL_REQUEST_RECEIPT",
  "BLOCKED",
  "UNBLOCKED",
  "REVIEW_REQUESTED",
  "REVIEW_RESULT",
  "TASK_DONE",
  "MENTIONED",
  "COMMENT",
] as const satisfies readonly (keyof NotificationData)[];

export const scheduledTaskNotificationTypes = [
  "OVERDUE_REQUESTER",
  "ESCALATED",
  "REQUEST_NO_RESPONSE",
  "STALE_REQUESTER",
] as const;

export const taskNotificationTypes = [
  ...taskActivityNotificationTypes,
  ...scheduledTaskNotificationTypes,
] as const;

type Notice = {
  [Type in (typeof taskActivityNotificationTypes)[number]]: {
    type: Type;
    data: NotificationData[Type];
    recipientIds: readonly string[];
    key: readonly (number | string)[];
  };
}[(typeof taskActivityNotificationTypes)[number]];

export type TaskNotificationEvent =
  | { type: "REQUEST_RECEIVED"; requestCycle: number }
  | ({ type: "REQUEST_ANSWERED"; requestCycle: number } & RequestAnswer)
  | { type: "DIRECT_ASSIGNED"; ownerChange: number }
  | { type: "VERBAL_REQUEST_RECEIPT"; dueDate: string }
  | { type: "BLOCKED"; blockCycle: number; mentionIds: readonly string[] }
  | { type: "UNBLOCKED"; blockCycle: number }
  | { type: "REVIEW_REQUESTED"; statusChange: number }
  | ({ type: "REVIEW_RESULT"; statusChange: number } & ReviewResult)
  | { type: "TASK_DONE"; statusChange: number }
  | { type: "COMMENT"; commentId: string; mentionIds: readonly string[] };

type NotificationTask = Pick<
  Task,
  | "id"
  | "ownerId"
  | "creatorId"
  | "requesterId"
  | "reviewerId"
  | "projectId"
  | "isPrivate"
>;

async function noticesForEvent(
  transaction: Prisma.TransactionClient,
  task: NotificationTask,
  event: TaskNotificationEvent,
): Promise<Notice[]> {
  switch (event.type) {
    case "REQUEST_RECEIVED":
      return [
        {
          type: event.type,
          data: { requestCycle: event.requestCycle },
          recipientIds: [task.ownerId],
          key: [task.id, event.requestCycle],
        },
      ];
    case "REQUEST_ANSWERED": {
      const { type, ...data } = event;
      return [
        {
          type,
          data,
          recipientIds: [task.requesterId],
          key: [
            task.id,
            data.requestCycle,
            data.action,
            ...(data.action === "ASK" ? [data.commentId] : []),
          ],
        },
      ];
    }
    case "DIRECT_ASSIGNED":
      return [
        {
          type: event.type,
          data: {},
          recipientIds: [task.ownerId],
          key: [task.id, event.ownerChange],
        },
      ];
    case "VERBAL_REQUEST_RECEIPT":
      return [
        {
          type: event.type,
          data: { dueDate: event.dueDate },
          recipientIds: [task.requesterId],
          key: [task.id],
        },
      ];
    case "BLOCKED": {
      const project = task.projectId
        ? await transaction.project.findUnique({
            where: { id: task.projectId },
            select: { ownerId: true },
          })
        : null;
      return [
        {
          type: event.type,
          data: { blockCycle: event.blockCycle },
          recipientIds: [
            task.requesterId,
            ...event.mentionIds,
            ...(project ? [project.ownerId] : []),
          ],
          key: [task.id, event.blockCycle],
        },
      ];
    }
    case "UNBLOCKED": {
      const receivers = await transaction.notification.findMany({
        where: {
          taskId: task.id,
          type: "BLOCKED",
          data: { path: ["blockCycle"], equals: event.blockCycle },
        },
        select: { userId: true },
      });
      return [
        {
          type: event.type,
          data: { blockCycle: event.blockCycle },
          recipientIds: receivers.map(({ userId }) => userId),
          key: [task.id, event.blockCycle],
        },
      ];
    }
    case "REVIEW_REQUESTED":
      return task.reviewerId
        ? [
            {
              type: event.type,
              data: {},
              recipientIds: [task.reviewerId],
              key: [task.id, event.statusChange],
            },
          ]
        : [];
    case "REVIEW_RESULT": {
      const { type, statusChange, ...data } = event;
      return [
        {
          type,
          data,
          recipientIds: [task.ownerId],
          key: [task.id, statusChange],
        },
      ];
    }
    case "TASK_DONE":
      return task.requesterId !== task.ownerId
        ? [
            {
              type: event.type,
              data: {},
              recipientIds: [task.requesterId],
              key: [task.id, event.statusChange],
            },
          ]
        : [];
    case "COMMENT": {
      const helpers = await transaction.taskHelper.findMany({
        where: { taskId: task.id },
        select: { userId: true },
      });
      const recipients = commentNoticeRecipients(
        [
          task.ownerId,
          task.requesterId,
          ...helpers.map(({ userId }) => userId),
        ],
        event.mentionIds,
      );
      const data = { commentId: event.commentId };
      const key = [event.commentId];
      return [
        { type: "MENTIONED", data, key, recipientIds: recipients.mentioned },
        {
          type: event.type,
          data,
          key,
          recipientIds: recipients.commented,
        },
      ];
    }
  }
}

/** Immutable audit counts distinguish completed event cycles even at the same clock instant. */
export function taskActivitySequence(
  transaction: Prisma.TransactionClient,
  taskId: string,
  type: "OWNER_CHANGED" | "BLOCKED" | "STATUS_CHANGED",
): Promise<number> {
  return transaction.activity.count({ where: { taskId, type } });
}

/** Call in the task mutation transaction, after its authorized changes and Activity append. */
export async function notify(
  transaction: Prisma.TransactionClient,
  actor: Actor,
  task: NotificationTask,
  now: Date,
  ...events: readonly TaskNotificationEvent[]
): Promise<void> {
  if (task.isPrivate) return;
  const notices = (
    await Promise.all(
      events.map((event) => noticesForEvent(transaction, task, event)),
    )
  ).flat();
  const candidates = new Set(
    notices.flatMap(({ recipientIds }) => recipientIds),
  );
  candidates.delete(actor.id);
  if (!candidates.size) return;
  const people = await transaction.user.findMany({
    where: { id: { in: [...candidates] }, active: true },
    select: {
      id: true,
      role: true,
      active: true,
      pushSubscriptions: { select: { id: true }, take: 1 },
    },
  });
  const eligible = new Map(
    people
      .filter((person) => can(person, "task.read", task))
      .map(({ id, pushSubscriptions }) => [id, pushSubscriptions.length > 0]),
  );
  const data = notices.flatMap((notice) =>
    [...new Set(notice.recipientIds)]
      .filter((id) => eligible.has(id))
      .map((userId) => ({
        userId,
        actorId: actor.id,
        taskId: task.id,
        projectId: task.projectId,
        type: notice.type,
        data: notice.data,
        dedupeKey:
          notice.type === "MENTIONED"
            ? `mention:${notice.data.commentId}:${userId}`
            : notificationDedupeKey(notice.type, notice.key, userId),
        createdAt: now,
        pushHeldAt:
          eligible.get(userId) && supportsTaskPush(notice.type) ? now : null,
      })),
  );
  if (data.length)
    await transaction.notification.createMany({ data, skipDuplicates: true });
}
