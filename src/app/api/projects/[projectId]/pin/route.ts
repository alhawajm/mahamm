import { systemClock } from "../../../../../lib/clock";
import {
  projectDtoSchema,
  projectPinInputSchema,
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
import { setProjectPinned } from "../../../../../server/services/projects";

export const runtime = "nodejs";
export async function POST(request: Request, context: ProjectRouteContext) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const input = projectInput(
      projectPinInputSchema,
      await readProjectJson(request),
    );
    const actor = await projectActor();
    const id = await projectParam(context);
    const { db } = await import("../../../../../server/db");
    return projectJson(
      projectDtoSchema.parse(
        await setProjectPinned(db, actor, id, input, systemClock),
      ),
    );
  });
}
