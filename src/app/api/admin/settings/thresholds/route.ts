import {
  adminThresholdsSchema,
  adminThresholdsUpdateSchema,
} from "../../../../../lib/admin-thresholds";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../../server/http/task-route";
import { requestClock } from "../../../../../server/request-clock";
import {
  getAdminThresholds,
  saveAdminThresholds,
} from "../../../../../server/services/admin-thresholds";
import { TaskError } from "../../../../../server/services/task-transaction";
import { adminSettingsActor } from "../_request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await adminSettingsActor(request);
    const { db } = await import("../../../../../server/db");
    return taskJson(
      adminThresholdsSchema.parse(await getAdminThresholds(db, actor)),
    );
  });
}

export async function PATCH(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await adminSettingsActor(request);
    const input = adminThresholdsUpdateSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../server/db");
    return taskJson(
      adminThresholdsSchema.parse(
        await saveAdminThresholds(
          db,
          actor,
          input.data,
          requestClock(request.headers),
        ),
      ),
    );
  });
}
