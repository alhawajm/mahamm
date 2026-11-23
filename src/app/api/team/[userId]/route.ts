import { teamPersonDtoSchema } from "../../../../lib/team";
import { getActor } from "../../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../../server/http/task-route";
import { requestClock } from "../../../../server/request-clock";
import { TaskError } from "../../../../server/services/task-transaction";
import { getTeamPerson } from "../../../../server/services/team";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const { userId } = await context.params;
    const { db } = await import("../../../../server/db");
    return taskJson(
      teamPersonDtoSchema.parse(
        await getTeamPerson(db, actor, userId, requestClock(request.headers)),
      ),
    );
  });
}
