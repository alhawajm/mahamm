import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../server/http/task-route";
import {
  pushActionRequestSchema,
  readPushActionSecret,
} from "../../../../server/notify/push-action-token";
import { requestClock } from "../../../../server/request-clock";
import { applyPushAction } from "../../../../server/services/push-actions";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

export function POST(request: Request) {
  return taskRoute(async () => {
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    requireTaskOrigin(request);
    const body = pushActionRequestSchema.safeParse(await readTaskJson(request));
    if (!body.success) throw new TaskError("INVALID_INPUT");
    const secret = readPushActionSecret(process.env.PUSH_ACTION_SECRET);
    if (!secret) throw new TaskError("UNAVAILABLE");
    const { db } = await import("../../../../server/db");
    await applyPushAction(
      db,
      body.data.token,
      secret,
      requestClock(request.headers),
      body.data.reason,
    );
    return taskJson({ ok: true });
  });
}
