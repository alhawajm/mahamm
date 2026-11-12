import { systemClock } from "../../../lib/clock";
import {
  projectCreateInputSchema,
  projectDtoSchema,
  projectListDtoSchema,
  projectListInputSchema,
} from "../../../lib/projects";
import {
  projectActor,
  projectInput,
  projectJson,
  projectRoute,
  projectSearch,
  readProjectJson,
  requireProjectOrigin,
} from "../../../server/http/project-route";
import { createProject, listProjects } from "../../../server/services/projects";

export const runtime = "nodejs";
export async function GET(request: Request) {
  return projectRoute(async () => {
    const actor = await projectActor();
    const input = projectInput(projectListInputSchema, projectSearch(request));
    const { db } = await import("../../../server/db");
    return projectJson(
      projectListDtoSchema.parse(
        await listProjects(db, actor, input, systemClock),
      ),
    );
  });
}
export async function POST(request: Request) {
  return projectRoute(async () => {
    requireProjectOrigin(request);
    const input = projectInput(
      projectCreateInputSchema,
      await readProjectJson(request),
    );
    const actor = await projectActor();
    const { db } = await import("../../../server/db");
    return projectJson(
      projectDtoSchema.parse(
        await createProject(db, actor, input, systemClock),
      ),
      201,
    );
  });
}
