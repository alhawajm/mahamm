import {
  eventTemplateCatalogSchema,
  eventTemplateSaveSchema,
  eventTemplateWriteResultSchema,
} from "../../../lib/event-templates";
import {
  projectInput,
  projectJson,
  projectRoute,
  readProjectJson,
  requireProjectOrigin,
} from "../../../server/http/project-route";
import { requestClock } from "../../../server/request-clock";
import {
  createEventTemplate,
  listEventTemplates,
} from "../../../server/services/event-templates";
import { eventTemplateRequest } from "./_request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return projectRoute(async () => {
    const actor = await eventTemplateRequest(request);
    const { db } = await import("../../../server/db");
    return projectJson(
      eventTemplateCatalogSchema.parse(await listEventTemplates(db, actor)),
    );
  });
}

export async function POST(request: Request) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const actor = await eventTemplateRequest(request, true);
    const input = projectInput(
      eventTemplateSaveSchema,
      await readProjectJson(request),
    );
    const { db } = await import("../../../server/db");
    const saved = await createEventTemplate(
      db,
      actor,
      input,
      requestClock(request.headers),
    );
    return projectJson(eventTemplateWriteResultSchema.parse(saved), 201);
  });
}
