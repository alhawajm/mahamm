import {
  eventPlanPreviewInputSchema,
  eventPlanPreviewSchema,
} from "../../../../../lib/event-plan";
import { projectIdentifierSchema } from "../../../../../lib/projects";
import { eventPlanActor } from "../../../../../server/http/event-plan-route";
import {
  projectInput,
  projectJson,
  projectRoute,
  projectSearch,
} from "../../../../../server/http/project-route";
import { previewEventPlan } from "../../../../../server/services/event-plans";

export const runtime = "nodejs";

export function GET(
  request: Request,
  context: { params: Promise<{ templateId: string }> },
) {
  return projectRoute(async () => {
    const actor = await eventPlanActor(request);
    const { date } = projectInput(
      eventPlanPreviewInputSchema,
      projectSearch(request),
    );
    const templateId = projectInput(
      projectIdentifierSchema,
      (await context.params).templateId,
    );
    const { db } = await import("../../../../../server/db");
    return projectJson(
      eventPlanPreviewSchema.parse(
        await previewEventPlan(db, actor, templateId, date),
      ),
    );
  });
}
