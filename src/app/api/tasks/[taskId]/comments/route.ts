import { systemClock } from "../../../../../lib/clock";
import {
  taskCommentInputSchema,
  taskCommentResultSchema,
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
import { addTaskComment } from "../../../../../server/services/task-detail";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function POST(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const input = taskCommentInputSchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    return taskJson(
      taskCommentResultSchema.parse(
        await addTaskComment(db, actor, id, input.data, systemClock),
      ),
      201,
    );
  });
}
