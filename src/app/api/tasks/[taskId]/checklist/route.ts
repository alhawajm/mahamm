import { systemClock } from "../../../../../lib/clock";
import {
  taskChecklistActionSchema,
  taskChecklistResultSchema,
} from "../../../../../lib/task-detail";
import { getActor } from "../../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskId,
  taskJson,
  taskRoute,
  type TaskRouteContext,
} from "../../../../../server/http/task-route";
import { changeChecklist } from "../../../../../server/services/task-detail";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function POST(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const input = taskChecklistActionSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    return taskJson(
      taskChecklistResultSchema.parse(
        await changeChecklist(db, actor, id, input.data, systemClock),
      ),
    );
  });
}
