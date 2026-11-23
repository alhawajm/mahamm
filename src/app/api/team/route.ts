import { teamDirectoryDtoSchema } from "../../../lib/team";
import { getActor } from "../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../server/http/task-route";
import { requestClock } from "../../../server/request-clock";
import { TaskError } from "../../../server/services/task-transaction";
import { listTeam } from "../../../server/services/team";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../server/db");
    return taskJson(
      teamDirectoryDtoSchema.parse(
        await listTeam(db, actor, requestClock(request.headers)),
      ),
    );
  });
}
