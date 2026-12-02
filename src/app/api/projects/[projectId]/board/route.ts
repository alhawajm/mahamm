import {
  boardMoveInputSchema,
  projectBoardDtoSchema,
} from "../../../../../lib/project-board";
import { projectTaskFiltersSchema } from "../../../../../lib/projects";
import { taskWipActorHeader } from "../../../../../lib/task-lifecycle";
import { getActor } from "../../../../../server/auth/auth";
import {
  projectActor,
  projectInput,
  projectJson,
  projectParam,
  projectRoute,
  projectSearch,
  type ProjectRouteContext,
} from "../../../../../server/http/project-route";
import {
  readTaskJson,
  requireTaskOrigin,
  taskResponse,
  taskRoute,
} from "../../../../../server/http/task-route";
import { requestClock } from "../../../../../server/request-clock";
import {
  getProjectBoard,
  moveProjectBoardTask,
} from "../../../../../server/services/project-board";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request, context: ProjectRouteContext) {
  return projectRoute(async () => {
    const actor = await projectActor();
    const id = await projectParam(context);
    const filters = projectInput(
      projectTaskFiltersSchema,
      projectSearch(request),
    );
    const { db } = await import("../../../../../server/db");
    const board = await getProjectBoard(
      db,
      actor,
      id,
      filters,
      requestClock(request.headers),
    );
    return projectJson(projectBoardDtoSchema.parse(board));
  });
}

export async function POST(request: Request, context: ProjectRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const input = boardMoveInputSchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const { command } = input.data;
    if (
      command.action === "START" &&
      command.pauseTaskId &&
      request.headers.get(taskWipActorHeader) !== actor.id
    )
      throw new TaskError("FORBIDDEN");
    const { projectId } = await context.params;
    const { db } = await import("../../../../../server/db");
    return taskResponse(
      await moveProjectBoardTask(
        db,
        actor,
        projectId,
        input.data,
        requestClock(request.headers),
      ),
    );
  });
}
