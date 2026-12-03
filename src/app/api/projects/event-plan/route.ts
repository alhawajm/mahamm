import {
  eventPlanCreateInputSchema,
  eventPlanCreateResultSchema,
} from "../../../../lib/event-plan";
import { eventPlanActor } from "../../../../server/http/event-plan-route";
import {
  projectInput,
  projectJson,
  projectRoute,
  readProjectJson,
  requireProjectOrigin,
} from "../../../../server/http/project-route";
import { requestClock } from "../../../../server/request-clock";
import { createEventPlan } from "../../../../server/services/event-plans";
import { ProjectError } from "../../../../server/services/project-transaction";

export const runtime = "nodejs";

export function POST(request: Request) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const actor = await eventPlanActor(request);
    if (new URL(request.url).search) throw new ProjectError("INVALID_INPUT");
    const input = projectInput(
      eventPlanCreateInputSchema,
      await readProjectJson(request),
    );
    const { db } = await import("../../../../server/db");
    return projectJson(
      eventPlanCreateResultSchema.parse(
        await createEventPlan(db, actor, input, requestClock(request.headers)),
      ),
      201,
    );
  });
}
