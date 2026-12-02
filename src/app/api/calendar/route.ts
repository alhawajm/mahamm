import {
  taskCalendarActorHeader,
  taskCalendarMonthSchema,
  taskCalendarSchema,
} from "../../../lib/task-calendar";
import { getActor } from "../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../server/http/task-route";
import { requestClock } from "../../../server/request-clock";
import { readTaskCalendar } from "../../../server/services/task-calendar";
import { TaskError } from "../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (request.headers.get(taskCalendarActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");

    const params = new URL(request.url).searchParams;
    if (
      [...params.keys()].some((key) => key !== "month") ||
      params.getAll("month").length > 1
    )
      throw new TaskError("INVALID_INPUT");
    const month = taskCalendarMonthSchema
      .optional()
      .safeParse(params.get("month") ?? undefined);
    if (!month.success) throw new TaskError("INVALID_INPUT");

    const { db } = await import("../../../server/db");
    return taskJson(
      taskCalendarSchema.parse(
        await readTaskCalendar(
          db,
          actor,
          month.data,
          requestClock(request.headers),
        ),
      ),
    );
  });
}
