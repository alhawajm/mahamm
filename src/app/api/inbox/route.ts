import { systemClock } from "../../../lib/clock";
import { inboxDtoSchema } from "../../../lib/inbox";
import { getActor } from "../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../server/http/task-route";
import { getInbox } from "../../../server/services/inbox";
import { TaskError } from "../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../server/db");
    return taskJson(
      inboxDtoSchema.parse(await getInbox(db, actor, systemClock)),
    );
  });
}
