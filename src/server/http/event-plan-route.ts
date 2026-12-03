import { eventPlanActorHeader } from "../../lib/event-plan";
import { ProjectError } from "../services/project-transaction";
import { projectActor } from "./project-route";

export async function eventPlanActor(request: Request) {
  const actor = await projectActor();
  if (request.headers.get(eventPlanActorHeader) !== actor.id)
    throw new ProjectError("FORBIDDEN");
  return actor;
}
