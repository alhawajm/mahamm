import { myDayDecisionRulesHeader, myDayDtoSchema } from "../../../lib/my-day";
import { auth } from "../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../server/http/task-route";
import { requestClock } from "../../../server/request-clock";
import { getMyDay } from "../../../server/services/my-day";
import { TaskError } from "../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actorId = (await auth())?.user.id;
    if (!actorId) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../server/db");
    return taskJson(
      myDayDtoSchema.parse(
        await getMyDay(
          db,
          { id: actorId },
          requestClock(request.headers),
          request.headers.get(myDayDecisionRulesHeader) === "1",
        ),
      ),
    );
  });
}
