import {
  personalStatsActorHeader,
  personalStatsSchema,
} from "../../../../lib/personal-stats";
import { taskIdentifierSchema } from "../../../../lib/tasks";
import { getActor } from "../../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../../server/http/task-route";
import { requestClock } from "../../../../server/request-clock";
import { readPersonalStats } from "../../../../server/services/personal-stats";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (request.headers.get(personalStatsActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");
    const { userId } = await context.params;
    const id = taskIdentifierSchema.safeParse(userId);
    if (new URL(request.url).search || !id.success || id.data !== userId)
      throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    return taskJson(
      personalStatsSchema.parse(
        await readPersonalStats(
          db,
          actor,
          userId,
          requestClock(request.headers),
        ),
      ),
    );
  });
}
