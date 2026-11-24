import {
  adminSettingsSchema,
  adminUserUpdateSchema,
} from "../../../../../../lib/admin-settings";
import { taskIdentifierSchema } from "../../../../../../lib/tasks";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../../../server/http/task-route";
import { requestClock } from "../../../../../../server/request-clock";
import { updateAdminUser } from "../../../../../../server/services/admin-settings";
import { TaskError } from "../../../../../../server/services/task-transaction";
import { adminSettingsActor } from "../../_request";

export const runtime = "nodejs";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await adminSettingsActor(request);
    const id = taskIdentifierSchema.safeParse((await context.params).userId);
    const input = adminUserUpdateSchema.safeParse(await readTaskJson(request));
    if (!id.success || !input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../../server/db");
    return taskJson(
      adminSettingsSchema.parse(
        await updateAdminUser(
          db,
          actor,
          id.data,
          input.data,
          requestClock(request.headers),
        ),
      ),
    );
  });
}
