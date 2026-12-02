import {
  overviewAttentionActorHeader,
  overviewAttentionDecisionSchema,
  overviewAttentionSchema,
} from "../../../../lib/overview-attention";
import { getActor } from "../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskResponse,
  taskRoute,
} from "../../../../server/http/task-route";
import { requestClock } from "../../../../server/request-clock";
import {
  readOverviewAttention,
  submitOverviewAttentionDecision,
} from "../../../../server/services/overview-attention";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

async function overviewActor(request: Request) {
  const actor = await getActor();
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
  if (request.headers.get(overviewAttentionActorHeader) !== actor.id)
    throw new TaskError("FORBIDDEN");
  return actor;
}

export async function GET(request: Request) {
  return taskRoute(async () => {
    const actor = await overviewActor(request);
    const { db } = await import("../../../../server/db");
    return taskJson(
      overviewAttentionSchema.parse(
        await readOverviewAttention(db, actor, requestClock(request.headers)),
      ),
    );
  });
}

export async function POST(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await overviewActor(request);
    const input = overviewAttentionDecisionSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    return taskResponse(
      await submitOverviewAttentionDecision(
        db,
        actor,
        input.data,
        requestClock(request.headers),
      ),
    );
  });
}
