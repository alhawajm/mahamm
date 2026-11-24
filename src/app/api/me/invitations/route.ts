import {
  issuedPersonalInvitationSchema,
  personalInvitationEmailInputSchema,
  personalInvitationListSchema,
} from "../../../../lib/personal-invitations";
import {
  readTaskJson,
  taskJson,
  taskRoute,
} from "../../../../server/http/task-route";
import { requestClock } from "../../../../server/request-clock";
import {
  getOwnPersonalInvitations,
  issuePersonalInvitation,
} from "../../../../server/services/personal-invitations";
import { TaskError } from "../../../../server/services/task-transaction";
import { personalInvitationActor } from "./_request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await personalInvitationActor(request);
    const { db } = await import("../../../../server/db");
    return taskJson(
      personalInvitationListSchema.parse(
        await getOwnPersonalInvitations(
          db,
          actor,
          requestClock(request.headers),
        ),
      ),
    );
  });
}

export async function POST(request: Request) {
  return taskRoute(async () => {
    const actor = await personalInvitationActor(request, true);
    const input = personalInvitationEmailInputSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    return taskJson(
      issuedPersonalInvitationSchema.parse(
        await issuePersonalInvitation(
          db,
          actor,
          input.data,
          requestClock(request.headers),
        ),
      ),
      201,
    );
  });
}
