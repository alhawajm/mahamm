import { weeklySummaryHeader } from "../../../../../lib/weekly-summary";
import { taskJson, taskRoute } from "../../../../../server/http/task-route";
import { getAdminSystem } from "../../../../../server/services/admin-system";
import { adminSettingsActor } from "../_request";

export const runtime = "nodejs";

export function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await adminSettingsActor(request);
    const { db } = await import("../../../../../server/db");
    return taskJson(
      await getAdminSystem(
        db,
        actor,
        request.headers.get(weeklySummaryHeader) === "1",
      ),
    );
  });
}
