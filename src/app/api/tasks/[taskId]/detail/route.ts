import { systemClock } from "../../../../../lib/clock";
import { taskDetailDtoSchema } from "../../../../../lib/task-detail";
import { taskSplitCapabilityHeader } from "../../../../../lib/task-split";
import { getActor } from "../../../../../server/auth/auth";
import {
  taskId,
  taskJson,
  taskRoute,
  type TaskRouteContext,
} from "../../../../../server/http/task-route";
import { getTaskDetail } from "../../../../../server/services/task-detail";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    return taskJson(
      taskDetailDtoSchema.parse(
        await getTaskDetail(
          db,
          actor,
          id,
          systemClock,
          request.headers.get(taskSplitCapabilityHeader) === "1",
        ),
      ),
    );
  });
}
