import { pushEndpointInputSchema } from "../../../../../lib/push-subscription";
import { notificationActor } from "../../../../../server/http/notification-route";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../../server/http/task-route";
import {
  createWebPushTransport,
  readWebPushConfig,
} from "../../../../../server/notify/web-push";
import { requestClock } from "../../../../../server/request-clock";
import { sendTestPush } from "../../../../../server/services/push-subscriptions";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export function POST(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await notificationActor(request);
    const input = pushEndpointInputSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success || new URL(request.url).search)
      throw new TaskError("INVALID_INPUT");
    const config = readWebPushConfig();
    if (!config) throw new TaskError("UNAVAILABLE");
    const { db } = await import("../../../../../server/db");
    const outcome = await sendTestPush(
      db,
      actor,
      input.data.endpoint,
      requestClock(request.headers),
      createWebPushTransport(config),
    );
    if (outcome === "throttled")
      return taskJson(
        {
          error: { code: "RATE_LIMITED", messageKey: "TaskErrors.unavailable" },
        },
        429,
      );
    if (outcome === "gone") throw new TaskError("NOT_FOUND");
    if (outcome === "failed") throw new TaskError("UNAVAILABLE");
    return taskJson({ ok: true });
  });
}
