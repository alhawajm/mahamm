import { z } from "zod";
import { dailyDigestAnchorId } from "./digest";
import { declineReasonSchema } from "./inbox";
import { taskDateSchema } from "./tasks";

export const notificationActorHeader = "x-mahamm-notification-actor";
export const dailyDigestNotificationHref = `/?digest=open#${dailyDigestAnchorId}`;
export const dailyDigestNotificationKeyPrefix = "digest:in-app:";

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

const notificationSchema = z.discriminatedUnion("kind", [
  taskNotificationSchema,
  digestNotificationSchema,
]);
export type NotificationFeedItem = z.infer<typeof notificationSchema>;

export const notificationUnreadSchema = z
  .object({
    unreadCount: z.number().int().nonnegative(),
  })
  .strict();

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
