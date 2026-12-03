import { z } from "zod";
import { dailyDigestAnchorId } from "./digest";

export const notificationActorHeader = "x-mahamm-notification-actor";
export const dailyDigestNotificationHref = `/?digest=open#${dailyDigestAnchorId}`;
export const eventRequestBatchHeader = "x-mahamm-event-request-batch";
export const eventRequestBatchHref = "/inbox?tab=received";
export const eventRequestBatchNotificationType = "EVENT_REQUEST_BATCH";

export const notificationUnreadSchema = z
  .object({
    unreadCount: z.number().int().nonnegative(),
  })
  .strict();
