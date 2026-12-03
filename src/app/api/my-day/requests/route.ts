import {
  myRequestsActorHeader,
  myRequestsSchema,
} from "../../../../lib/my-requests";
import { getActor } from "../../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../../server/http/task-route";
import { getMyRequests } from "../../../../server/services/my-requests";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

export function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (request.headers.get(myRequestsActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    return taskJson(myRequestsSchema.parse(await getMyRequests(db, actor)));
  });
}
