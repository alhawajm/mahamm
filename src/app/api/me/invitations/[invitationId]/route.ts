import {
  personalInvitationRevokeInputSchema,
  personalInvitationSchema,
} from "../../../../../lib/personal-invitations";
import { taskIdentifierSchema } from "../../../../../lib/tasks";
import {
  readTaskJson,
  taskJson,
  taskRoute,
} from "../../../../../server/http/task-route";
import { requestClock } from "../../../../../server/request-clock";
import { revokeOwnPersonalInvitation } from "../../../../../server/services/personal-invitations";
import { TaskError } from "../../../../../server/services/task-transaction";
import { personalInvitationActor } from "../_request";

export const runtime = "nodejs";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ invitationId: string }> },
) {
  return taskRoute(async () => {
    const actor = await personalInvitationActor(request, true);
    const id = taskIdentifierSchema.safeParse(
      (await context.params).invitationId,
    );
    const input = personalInvitationRevokeInputSchema.safeParse(
      await readTaskJson(request),
    );
    if (!id.success || !input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../server/db");
    return taskJson(
      personalInvitationSchema.parse(
        await revokeOwnPersonalInvitation(
          db,
          actor,
          id.data,
          requestClock(request.headers),
        ),
      ),
    );
  });
}
