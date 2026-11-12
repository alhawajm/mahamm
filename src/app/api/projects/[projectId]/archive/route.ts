import { systemClock } from "../../../../../lib/clock";
import {
  projectArchiveInputSchema,
  projectDtoSchema,
} from "../../../../../lib/projects";
import {
  projectActor,
  projectInput,
  projectJson,
  projectParam,
  projectRoute,
  readProjectJson,
  requireProjectOrigin,
  type ProjectRouteContext,
} from "../../../../../server/http/project-route";
import { setProjectArchived } from "../../../../../server/services/projects";

export const runtime = "nodejs";
export async function POST(request: Request, context: ProjectRouteContext) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const input = projectInput(
      projectArchiveInputSchema,
      await readProjectJson(request),
    );
    const actor = await projectActor();
    const id = await projectParam(context);
    const { db } = await import("../../../../../server/db");
    return projectJson(
      projectDtoSchema.parse(
        await setProjectArchived(db, actor, id, input, systemClock),
      ),
    );
  });
}
