import {
  markNotificationsReadSchema,
  notificationCursorSchema,
  notificationFeedSchema,
  notificationUnreadSchema,
} from "../../../lib/notifications";
import {
  notificationActor,
  notificationVisibility,
} from "../../../server/http/notification-route";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../server/http/task-route";
import { requestClock } from "../../../server/request-clock";
import {
  getNotifications,
  markNotificationsRead,
} from "../../../server/services/notifications";
import { TaskError } from "../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await notificationActor(request);
    const search = new URL(request.url).searchParams;
    const entries = [...search.entries()];
    if (entries.length > 1 || (entries.length && entries[0][0] !== "cursor")) {
      throw new TaskError("INVALID_INPUT");
    }
    const cursor = entries.length
      ? notificationCursorSchema.safeParse(entries[0][1])
      : undefined;
    if (cursor && !cursor.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../server/db");
    return taskJson(
      notificationFeedSchema.parse(
        await getNotifications(
          db,
          actor,
          requestClock(request.headers),
          cursor?.data,
          notificationVisibility(request),
        ),
      ),
    );
  });
}

export async function PATCH(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await notificationActor(request);
    const input = markNotificationsReadSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success || new URL(request.url).search)
      throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../server/db");
    return taskJson(
      notificationUnreadSchema.parse(
        await markNotificationsRead(
          db,
          actor,
          input.data,
          requestClock(request.headers),
          notificationVisibility(request),
        ),
      ),
    );
  });
}
