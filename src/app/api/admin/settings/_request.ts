import { adminSettingsActorHeader } from "../../../../lib/admin-settings";
import { getActor } from "../../../../server/auth/auth";
import { can } from "../../../../server/auth/permissions";
import { TaskError } from "../../../../server/services/task-transaction";

export async function adminSettingsActor(request: Request) {
  const actor = await getActor();
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  if (
    !can(actor, "admin.manage") ||
    request.headers.get(adminSettingsActorHeader) !== actor.id
  ) {
    throw new TaskError("FORBIDDEN");
  }
  if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
  return actor;
}
