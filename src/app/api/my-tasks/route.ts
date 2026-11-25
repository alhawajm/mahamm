import { myTasksActorHeader, myTasksSchema } from "../../../lib/my-tasks";
import { getActor } from "../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../server/http/task-route";
import { getMyTasks } from "../../../server/services/my-tasks";
import { TaskError } from "../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    if (request.headers.get(myTasksActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");
    const { db } = await import("../../../server/db");
    return taskJson(myTasksSchema.parse(await getMyTasks(db, actor)));
  });
}
