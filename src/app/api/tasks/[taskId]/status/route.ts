import { systemClock } from "../../../../../lib/clock";
import { taskStatusInputSchema } from "../../../../../lib/task-lifecycle";
import { getActor } from "../../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskId,
  taskResponse,
  taskRoute,
  type TaskRouteContext,
} from "../../../../../server/http/task-route";
import { changeTaskStatus } from "../../../../../server/services/task-lifecycle";
import { TaskError } from "../../../../../server/services/tasks";

export const runtime = "nodejs";

export async function POST(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const input = taskStatusInputSchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    return taskResponse(
      await changeTaskStatus(db, actor, id, input.data, systemClock),
    );
  });
}
