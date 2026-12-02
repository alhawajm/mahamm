import { systemClock } from "../../../../../lib/clock";
import {
  taskStatusInputSchema,
  taskWipActorHeader,
  taskWipOptionsSchema,
} from "../../../../../lib/task-lifecycle";
import { getActor } from "../../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskId,
  taskJson,
  taskResponse,
  taskRoute,
  type TaskRouteContext,
} from "../../../../../server/http/task-route";
import {
  changeTaskStatus,
  getTaskWipOptions,
} from "../../../../../server/services/task-lifecycle";
import { TaskError } from "../../../../../server/services/tasks";

export const runtime = "nodejs";

export async function GET(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (request.headers.get(taskWipActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    return taskJson(
      taskWipOptionsSchema.parse(
        await getTaskWipOptions(db, actor, id, systemClock),
      ),
    );
  });
}

export async function POST(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const input = taskStatusInputSchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (
      input.data.action === "START" &&
      input.data.pauseTaskId &&
      request.headers.get(taskWipActorHeader) !== actor.id
    )
      throw new TaskError("FORBIDDEN");
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    return taskResponse(
      await changeTaskStatus(db, actor, id, input.data, systemClock),
    );
  });
}
