import { systemClock } from "../../../../../lib/clock";
import { inboxActionSchema } from "../../../../../lib/inbox";
import { getActor } from "../../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskId,
  taskResponse,
  taskRoute,
  type TaskRouteContext,
} from "../../../../../server/http/task-route";
import { applyInboxAction } from "../../../../../server/services/inbox-actions";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function POST(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const input = inboxActionSchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    return taskResponse(
      await applyInboxAction(db, actor, id, input.data, systemClock),
    );
  });
}
