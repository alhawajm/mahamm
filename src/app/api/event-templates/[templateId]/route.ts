import {
  eventTemplatePatchSchema,
  eventTemplateWriteResultSchema,
} from "../../../../lib/event-templates";
import {
  projectInput,
  projectJson,
  projectRoute,
  readProjectJson,
  requireProjectOrigin,
} from "../../../../server/http/project-route";
import { requestClock } from "../../../../server/request-clock";
import {
  getEventTemplateEditorEntry,
  updateEventTemplate,
} from "../../../../server/services/event-templates";
import { eventTemplateRequest } from "../_request";

type Context = { params: Promise<{ templateId: string }> };
export const runtime = "nodejs";

export async function GET(request: Request, { params }: Context) {
  return projectRoute(async () => {
    const actor = await eventTemplateRequest(request, true);
    const { templateId } = await params;
    const { db } = await import("../../../../server/db");
    return projectJson(
      eventTemplateWriteResultSchema.parse(
        await getEventTemplateEditorEntry(db, actor, templateId),
      ),
    );
  });
}

export async function PATCH(request: Request, { params }: Context) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const actor = await eventTemplateRequest(request, true);
    const { templateId } = await params;
    const input = projectInput(
      eventTemplatePatchSchema,
      await readProjectJson(request),
    );
    const { db } = await import("../../../../server/db");
    const saved = await updateEventTemplate(
      db,
      actor,
      templateId,
      input,
      requestClock(request.headers),
    );
    return projectJson(eventTemplateWriteResultSchema.parse(saved));
  });
}
