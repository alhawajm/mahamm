import { adminSettingsSchema } from "../../../../lib/admin-settings";
import { taskJson, taskRoute } from "../../../../server/http/task-route";
import { getAdminSettings } from "../../../../server/services/admin-settings";
import { adminSettingsActor } from "./_request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await adminSettingsActor(request);
    const { db } = await import("../../../../server/db");
    return taskJson(
      adminSettingsSchema.parse(await getAdminSettings(db, actor)),
    );
  });
}
