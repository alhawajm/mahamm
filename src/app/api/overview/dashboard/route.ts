import { overviewAttentionActorHeader } from "../../../../lib/overview-attention";
import {
  overviewDashboardSchema,
  overviewTileDataSchema,
  overviewTileSchema,
} from "../../../../lib/overview-dashboard";
import { getActor } from "../../../../server/auth/auth";
import { taskJson, taskRoute } from "../../../../server/http/task-route";
import { requestClock } from "../../../../server/request-clock";
import {
  readOverviewDashboard,
  readOverviewTile,
} from "../../../../server/services/overview-dashboard";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (request.headers.get(overviewAttentionActorHeader) !== actor.id)
      throw new TaskError("FORBIDDEN");

    const params = new URL(request.url).searchParams;
    if (
      [...params.keys()].some((key) => key !== "tile") ||
      params.getAll("tile").length > 1
    )
      throw new TaskError("INVALID_INPUT");
    const tile = overviewTileSchema
      .optional()
      .safeParse(params.get("tile") ?? undefined);
    if (!tile.success) throw new TaskError("INVALID_INPUT");

    const { db } = await import("../../../../server/db");
    const clock = requestClock(request.headers);
    if (tile.data)
      return taskJson(
        overviewTileDataSchema.parse(
          await readOverviewTile(db, actor, tile.data, clock),
        ),
      );
    return taskJson(
      overviewDashboardSchema.parse(
        await readOverviewDashboard(db, actor, clock),
      ),
    );
  });
}
