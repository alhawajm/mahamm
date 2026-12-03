import { eventTemplateActorHeader } from "../../../lib/event-templates";
import { projectActor } from "../../../server/http/project-route";
import { ProjectError } from "../../../server/services/project-transaction";

export async function eventTemplateRequest(
  request: Request,
  bindActor = false,
) {
  const actor = await projectActor();
  const expected = request.headers.get(eventTemplateActorHeader);
  if ((bindActor || expected !== null) && expected !== actor.id) {
    throw new ProjectError("FORBIDDEN");
  }
  if (new URL(request.url).search) throw new ProjectError("INVALID_INPUT");
  return actor;
}
