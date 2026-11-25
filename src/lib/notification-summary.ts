import { z } from "zod";
import { dailyDigestAnchorId } from "./digest";

export const notificationActorHeader = "x-mahamm-notification-actor";
export const dailyDigestNotificationHref = `/?digest=open#${dailyDigestAnchorId}`;

export const notificationUnreadSchema = z
  .object({
    unreadCount: z.number().int().nonnegative(),
  })
  .strict();
