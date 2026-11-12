import { systemClock } from "../../../lib/clock";
import { taskCreateInputSchema } from "../../../lib/tasks";
import { getActor } from "../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskResponse,
  taskRoute,
} from "../../../server/http/task-route";
import { createTask, TaskError } from "../../../server/services/tasks";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const input = taskCreateInputSchema.safeParse(await readTaskJson(request));
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const { db } = await import("../../../server/db");
    return taskResponse(
      await createTask(db, actor, input.data, systemClock),
      201,
    );
  });
}
