import {
  myDayTaskSplitActorHeader,
  myDayTaskSplitSchema,
} from "../../../../../lib/task-split";
import { getActor } from "../../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskId,
  taskResponse,
  taskRoute,
  type TaskRouteContext,
} from "../../../../../server/http/task-route";
import { requestClock } from "../../../../../server/request-clock";
import { splitMyDayTask } from "../../../../../server/services/task-split";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function POST(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (request.headers.get(myDayTaskSplitActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");
    const input = myDayTaskSplitSchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    return taskResponse(
      await splitMyDayTask(
        db,
        actor,
        id,
        input.data,
        requestClock(request.headers),
      ),
    );
  });
}
