import {
  weeklyReviewActorHeader,
  weeklyReviewSchema,
} from "../../../lib/weekly-review";
import { getActor } from "../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../server/http/task-route";
import { requestClock } from "../../../server/request-clock";
import { readWeeklyReview } from "../../../server/services/weekly-review";
import { TaskError } from "../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    if (request.headers.get(weeklyReviewActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");
    const { db } = await import("../../../server/db");
    return taskJson(
      weeklyReviewSchema.parse(
        await readWeeklyReview(db, actor, requestClock(request.headers)),
      ),
    );
  });
}
