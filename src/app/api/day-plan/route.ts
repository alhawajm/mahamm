import {
  dayPlanContextSchema,
  dayPlanInputSchema,
  dayPlanResultSchema,
} from "../../../lib/day-plan";
import { getActor } from "../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../server/http/task-route";
import { requestClock } from "../../../server/request-clock";
import {
  getDayPlanContext,
  startDayPlan,
} from "../../../server/services/day-plan";
import { TaskError } from "../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../server/db");
    return taskJson(
      dayPlanContextSchema.parse(
        await getDayPlanContext(db, actor, requestClock(request.headers)),
      ),
    );
  });
}

export async function POST(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const input = dayPlanInputSchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const { db } = await import("../../../server/db");
    return taskJson(
      dayPlanResultSchema.parse(
        await startDayPlan(
          db,
          actor,
          input.data,
          requestClock(request.headers),
        ),
      ),
    );
  });
}
