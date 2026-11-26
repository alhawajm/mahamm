import { notificationUnreadSchema } from "../../../../lib/notifications";
import {
  notificationActor,
  notificationVisibility,
} from "../../../../server/http/notification-route";
import { taskJson, taskRoute } from "../../../../server/http/task-route";
import { getUnreadNotifications } from "../../../../server/services/notifications";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await notificationActor(request);
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    return taskJson(
      notificationUnreadSchema.parse(
        await getUnreadNotifications(
          db,
          actor,
          notificationVisibility(request),
        ),
      ),
    );
  });
}
