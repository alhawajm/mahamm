import { systemClock } from "../../../../lib/clock";
import {
  projectDeletedDtoSchema,
  projectDetailDtoSchema,
  projectDtoSchema,
  projectTaskFiltersSchema,
  projectUpdateInputSchema,
} from "../../../../lib/projects";
import {
  projectActor,
  projectInput,
  projectJson,
  projectParam,
  projectRoute,
  projectSearch,
  readProjectJson,
  requireProjectOrigin,
  type ProjectRouteContext,
} from "../../../../server/http/project-route";
import { requestClock } from "../../../../server/request-clock";
import {
  deleteProject,
  getProject,
  updateProject,
} from "../../../../server/services/projects";

export const runtime = "nodejs";
export async function GET(request: Request, context: ProjectRouteContext) {
  return projectRoute(async () => {
    const actor = await projectActor();
    const id = await projectParam(context);
    const input = projectInput(
      projectTaskFiltersSchema,
      projectSearch(request),
    );
    const { db } = await import("../../../../server/db");
    return projectJson(
      projectDetailDtoSchema.parse(
        await getProject(db, actor, id, input, requestClock(request.headers)),
      ),
    );
  });
}
export async function PATCH(request: Request, context: ProjectRouteContext) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const input = projectInput(
      projectUpdateInputSchema,
      await readProjectJson(request),
    );
    const actor = await projectActor();
    const id = await projectParam(context);
    const { db } = await import("../../../../server/db");
    return projectJson(
      projectDtoSchema.parse(
        await updateProject(db, actor, id, input, systemClock),
      ),
    );
  });
}
export async function DELETE(request: Request, context: ProjectRouteContext) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const actor = await projectActor();
    const id = await projectParam(context);
    const { db } = await import("../../../../server/db");
    return projectJson(
      projectDeletedDtoSchema.parse(
        await deleteProject(db, actor, id, systemClock),
      ),
    );
  });
}
