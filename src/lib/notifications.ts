import { z } from "zod";
import { declineReasonSchema } from "./inbox";
import {
  dailyDigestNotificationHref,
  eventRequestBatchHref,
  notificationUnreadSchema,
} from "./notification-summary";
import { taskDateSchema } from "./tasks";
import { weeklySummaryHref, weeklySummaryWeekSchema } from "./weekly-summary";

export {
  dailyDigestNotificationHref,
  notificationActorHeader,
  notificationUnreadSchema,
} from "./notification-summary";

export const dailyDigestNotificationKeyPrefix = "digest:in-app:";
export const failureSummaryNotificationKeyPrefix = "failure-summary:in-app:";

export const failureSummaryDataSchema = z.strictObject({
  date: taskDateSchema,
  failedRuns: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  affectedJobs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
});

export const weeklySummaryNotificationDataSchema = z.strictObject({
  weekStart: weeklySummaryWeekSchema,
});

const notificationId = z.string().regex(/^[A-Za-z0-9_-]{1,150}$/);
const instant = z.iso.datetime();
export const notificationCursorSchema = z
  .string()
  .max(180)
  .transform((cursor, context) => {
    const parts = cursor.split("|");
    const createdAt = instant.safeParse(parts[0]);
    const id = notificationId.safeParse(parts[1]);
    if (parts.length !== 2 || !createdAt.success || !id.success) {
      context.addIssue({ code: "custom", message: "Invalid feed cursor." });
      return z.NEVER;
    }
    return { createdAt: createdAt.data, id: id.data };
  });
export type NotificationCursor = z.infer<typeof notificationCursorSchema>;

export const markNotificationsReadSchema = z.union([
  z.object({ id: notificationId }).strict(),
  z.object({ all: z.literal(true) }).strict(),
]);
export type MarkNotificationsRead = z.infer<typeof markNotificationsReadSchema>;

const notificationKindSchema = z.enum([
  "requestReceived",
  "requestReassigned",
  "requestAnswered",
  "requestAccepted",
  "requestDeclined",
  "requestMerged",
  "requestQuestion",
  "directAssigned",
  "verbalReceipt",
  "blocked",
  "unblocked",
  "reviewRequested",
  "reviewResult",
  "reviewApproved",
  "reviewReturned",
  "overdueRequester",
  "escalated",
  "requestNoResponse",
  "staleRequester",
  "taskDone",
  "mentioned",
  "comment",
]);

const notificationDetails = {
  id: notificationId,
  createdAt: instant,
  readAt: instant.nullable(),
};

const taskNotificationSchema = z
  .object({
    ...notificationDetails,
    kind: notificationKindSchema,
    actor: z
      .union([
        z
          .object({ nameEn: z.string(), nameAr: z.string().nullable() })
          .strict(),
        z.literal("FORMER_MEMBER"),
      ])
      .nullable(),
    taskTitle: z.string(),
    href: z
      .string()
      .regex(/^\/(?:tasks\/[^/?#]+|inbox\?tab=(?:received|sent)&task=[^&#]+)$/),
    dueDate: taskDateSchema.nullable(),
    declineReason: declineReasonSchema.nullable(),
  })
  .strict();
export type TaskNotification = z.infer<typeof taskNotificationSchema>;

const digestNotificationSchema = z.strictObject({
  ...notificationDetails,
  kind: z.literal("dailyDigest"),
  href: z.literal(dailyDigestNotificationHref),
});

const failureSummaryNotificationSchema = failureSummaryDataSchema.extend({
  ...notificationDetails,
  kind: z.literal("jobFailureSummary"),
  href: z.literal("/settings/admin"),
});

const weeklySummaryNotificationSchema = weeklySummaryNotificationDataSchema
  .extend({
    ...notificationDetails,
    kind: z.literal("weeklySummary"),
    href: z.string(),
  })
  .refine(({ href, weekStart }) => href === weeklySummaryHref(weekStart));

const eventRequestBatchNotificationSchema = z.strictObject({
  ...notificationDetails,
  kind: z.literal("eventRequestBatch"),
  href: z.literal(eventRequestBatchHref),
});

const notificationSchema = z.discriminatedUnion("kind", [
  taskNotificationSchema,
  digestNotificationSchema,
  failureSummaryNotificationSchema,
  weeklySummaryNotificationSchema,
  eventRequestBatchNotificationSchema,
]);
export type NotificationFeedItem = z.infer<typeof notificationSchema>;

export const notificationFeedSchema = notificationUnreadSchema.extend({
  groups: z
    .object({
      today: z.array(notificationSchema),
      earlier: z.array(notificationSchema),
    })
    .strict(),
  nextCursor: z.string().nullable(),
});

export type NotificationFeed = z.infer<typeof notificationFeedSchema>;
