import {
  adminDepartmentInputSchema,
  adminSettingsSchema,
} from "../../../../../lib/admin-settings";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../../server/http/task-route";
import { createAdminDepartment } from "../../../../../server/services/admin-settings";
import { TaskError } from "../../../../../server/services/task-transaction";
import { adminSettingsActor } from "../_request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await adminSettingsActor(request);
    const input = adminDepartmentInputSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../server/db");
    return taskJson(
      adminSettingsSchema.parse(
        await createAdminDepartment(db, actor, input.data),
      ),
      201,
    );
  });
}
