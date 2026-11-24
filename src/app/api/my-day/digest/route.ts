import {
  dailyDigestActorHeader,
  digestContentSchema,
} from "../../../../lib/digest";
import { getActor } from "../../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../../server/http/task-route";
import { requestClock } from "../../../../server/request-clock";
import { getDigestContent } from "../../../../server/services/digest-content";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    // A background tab may outlive the session that rendered its page.
    if (request.headers.get(dailyDigestActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");
    const { db } = await import("../../../../server/db");
    return taskJson(
      digestContentSchema.parse(
        await getDigestContent(db, actor, requestClock(request.headers)),
      ),
    );
  });
}
