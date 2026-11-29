import {
  captureReplayHeaders,
  captureReplaySchema,
} from "../../../lib/capture-replay";
import { taskCreateInputSchema } from "../../../lib/tasks";
import { getActor } from "../../../server/auth/auth";
import { requestClock } from "../../../server/request-clock";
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
    const capture = {
      actorId: request.headers.get(captureReplayHeaders.actor),
      id: request.headers.get(captureReplayHeaders.id),
      capturedAt: request.headers.get(captureReplayHeaders.capturedAt),
    };
    const supplied = Object.values(capture).some((value) => value !== null);
    const replay = supplied
      ? captureReplaySchema.safeParse(capture)
      : undefined;
    if (replay && !replay.success) throw new TaskError("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (replay?.data && replay.data.actorId !== actor.id)
      throw new TaskError("FORBIDDEN");
    const { db } = await import("../../../server/db");
    const clock = requestClock(request.headers);
    return taskResponse(
      replay?.data
        ? await createTask(db, actor, input.data, clock, replay.data)
        : await createTask(db, actor, input.data, clock),
      201,
    );
  });
}
