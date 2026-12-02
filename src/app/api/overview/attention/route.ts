import {
  overviewAttentionActorHeader,
  overviewAttentionSchema,
} from "../../../../lib/overview-attention";
import { getActor } from "../../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../../server/http/task-route";
import { requestClock } from "../../../../server/request-clock";
import { readOverviewAttention } from "../../../../server/services/overview-attention";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    if (request.headers.get(overviewAttentionActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");
    const { db } = await import("../../../../server/db");
    return taskJson(
      overviewAttentionSchema.parse(
        await readOverviewAttention(db, actor, requestClock(request.headers)),
      ),
    );
  });
}
