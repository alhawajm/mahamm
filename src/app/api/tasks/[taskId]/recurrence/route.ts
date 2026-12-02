import {
  taskRecurrenceActorHeader,
  taskRecurrenceInputSchema,
  taskRecurrenceSchema,
} from "../../../../../lib/task-recurrence";
import { getActor } from "../../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskId,
  taskJson,
  taskRoute,
  type TaskRouteContext,
} from "../../../../../server/http/task-route";
import { requestClock } from "../../../../../server/request-clock";
import {
  getTaskRecurrence,
  updateTaskRecurrence,
} from "../../../../../server/services/recurrences";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

async function recurrenceActor(request: Request) {
  const actor = await getActor();
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  const expected = request.headers.get(taskRecurrenceActorHeader);
  if (expected !== null && expected !== actor.id)
    throw new TaskError("FORBIDDEN");
  return actor;
}

export async function GET(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    const actor = await recurrenceActor(request);
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    return taskJson(
      taskRecurrenceSchema.parse(await getTaskRecurrence(db, actor, id)),
    );
  });
}

export async function POST(request: Request, context: TaskRouteContext) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await recurrenceActor(request);
    const id = await taskId(context);
    const input = taskRecurrenceInputSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../server/db");
    return taskJson(
      taskRecurrenceSchema.parse(
        await updateTaskRecurrence(
          db,
          actor,
          id,
          input.data,
          requestClock(request.headers),
        ),
      ),
    );
  });
}
