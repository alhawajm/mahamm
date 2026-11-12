import { z } from "zod";
import { systemClock } from "../../../../lib/clock";
import {
  taskIdentifierSchema,
  taskUpdateInputSchema,
} from "../../../../lib/tasks";
import { getActor } from "../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskId,
  taskJson,
  taskResponse,
  taskRoute,
  type TaskRouteContext,
} from "../../../../server/http/task-route";
import {
  deleteTask,
  getTask,
  TaskError,
  updateTask,
} from "../../../../server/services/tasks";

export const runtime = "nodejs";
const deletedSchema = z.object({ id: taskIdentifierSchema }).strict();

export async function GET(_request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const id = await taskId(context);
    const { db } = await import("../../../../server/db");
    return taskResponse(await getTask(db, actor, id));
  });
}

export async function PATCH(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const input = taskUpdateInputSchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const id = await taskId(context);
    const { db } = await import("../../../../server/db");
    return taskResponse(
      await updateTask(db, actor, id, input.data, systemClock),
    );
  });
}

export async function DELETE(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const id = await taskId(context);
    const { db } = await import("../../../../server/db");
    return taskJson(
      deletedSchema.parse(await deleteTask(db, actor, id, systemClock)),
    );
  });
}
