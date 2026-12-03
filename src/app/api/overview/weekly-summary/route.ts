import {
  weeklySummaryActorHeader,
  weeklySummarySchema,
  weeklySummaryWeekSchema,
} from "../../../../lib/weekly-summary";
import { getActor } from "../../../../server/auth/auth";
import { can } from "../../../../server/auth/permissions";
import { taskJson, taskRoute } from "../../../../server/http/task-route";
import { TaskError } from "../../../../server/services/task-transaction";
import { readWeeklySummary } from "../../../../server/services/weekly-summary";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (
      request.headers.get(weeklySummaryActorHeader) !== actor.id ||
      !can(actor, "overview.read")
    ) {
      throw new TaskError("FORBIDDEN");
    }

    const params = new URL(request.url).searchParams;
    if (
      [...params.keys()].some((key) => key !== "week") ||
      params.getAll("week").length > 1
    ) {
      throw new TaskError("INVALID_INPUT");
    }
    const week = weeklySummaryWeekSchema
      .nullable()
      .safeParse(params.get("week"));
    if (!week.success) throw new TaskError("INVALID_INPUT");

    const { db } = await import("../../../../server/db");
    return taskJson(
      weeklySummarySchema.parse(await readWeeklySummary(db, actor, week.data)),
    );
  });
}
