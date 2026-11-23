import { systemClock } from "../../../../lib/clock";
import { projectViewDtoSchema } from "../../../../lib/project-view";
import {
  projectActor,
  projectInput,
  projectJson,
  projectRoute,
  readProjectJson,
  requireProjectOrigin,
} from "../../../../server/http/project-route";
import {
  getOwnProjectView,
  updateOwnProjectView,
} from "../../../../server/services/project-view";

export const runtime = "nodejs";

export async function GET() {
  return projectRoute(async () => {
    const actor = await projectActor();
    const { db } = await import("../../../../server/db");
    return projectJson(
      projectViewDtoSchema.parse(await getOwnProjectView(db, actor)),
    );
  });
}

export async function PATCH(request: Request) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const input = projectInput(
      projectViewDtoSchema,
      await readProjectJson(request),
    );
    const actor = await projectActor();
    const { db } = await import("../../../../server/db");
    return projectJson(
      projectViewDtoSchema.parse(
        await updateOwnProjectView(db, actor, input, systemClock),
      ),
    );
  });
}
