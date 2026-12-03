import {
  eventPlanAssignmentResultSchema,
  eventPlanAssignmentSchema,
  eventPlanSchema,
} from "../../../../../lib/event-plan";
import { eventPlanActor } from "../../../../../server/http/event-plan-route";
import {
  projectInput,
  projectJson,
  projectParam,
  projectRoute,
  readProjectJson,
  requireProjectOrigin,
  type ProjectRouteContext,
} from "../../../../../server/http/project-route";
import { requestClock } from "../../../../../server/request-clock";
import {
  assignEventPlanStep,
  getEventPlan,
} from "../../../../../server/services/event-plans";
import { ProjectError } from "../../../../../server/services/project-transaction";

export const runtime = "nodejs";

export function GET(request: Request, context: ProjectRouteContext) {
  return projectRoute(async () => {
    const actor = await eventPlanActor(request);
    const projectId = await projectParam(context);
    if (new URL(request.url).search) throw new ProjectError("INVALID_INPUT");
    const { db } = await import("../../../../../server/db");
    return projectJson(
      eventPlanSchema.parse(await getEventPlan(db, actor, projectId)),
    );
  });
}

export function POST(request: Request, context: ProjectRouteContext) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const actor = await eventPlanActor(request);
    const projectId = await projectParam(context);
    if (new URL(request.url).search) throw new ProjectError("INVALID_INPUT");
    const input = projectInput(
      eventPlanAssignmentSchema,
      await readProjectJson(request),
    );
    const { db } = await import("../../../../../server/db");
    return projectJson(
      eventPlanAssignmentResultSchema.parse(
        await assignEventPlanStep(
          db,
          actor,
          projectId,
          input,
          requestClock(request.headers),
        ),
      ),
    );
  });
}
