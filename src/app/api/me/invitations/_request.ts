import { personalInvitationActorHeader } from "../../../../lib/personal-invitations";
import { getActor } from "../../../../server/auth/auth";
import { readAuthEnvironment } from "../../../../server/auth/environment";
import { requireTaskOrigin } from "../../../../server/http/task-route";
import { TaskError } from "../../../../server/services/task-transaction";

export async function personalInvitationActor(
  request: Request,
  mutation = false,
) {
  if (!readAuthEnvironment(process.env).personal)
    throw new TaskError("NOT_FOUND");
  if (mutation) requireTaskOrigin(request);
  const actor = await getActor();
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  if (request.headers.get(personalInvitationActorHeader) !== actor.id)
    throw new TaskError("FORBIDDEN");
  if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
  return actor;
}
