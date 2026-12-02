import { taskSplitCapabilityHeader } from "../../../lib/task-split";
import {
  weeklyReviewActorHeader,
  weeklyReviewModeHeader,
  weeklyReviewSchema,
} from "../../../lib/weekly-review";
import { weeklyReviewMutationSchema } from "../../../lib/weekly-review-decision";
import { getActor } from "../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../server/http/task-route";
import { requestClock } from "../../../server/request-clock";
import { readWeeklyReview } from "../../../server/services/weekly-review";
import { submitWeeklyReviewMutation } from "../../../server/services/weekly-review-decision";
import { TaskError } from "../../../server/services/task-transaction";

export const runtime = "nodejs";

async function reviewRequest(request: Request) {
  const actor = await getActor();
  if (!actor) throw new TaskError("UNAUTHENTICATED");
  if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
  if (request.headers.get(weeklyReviewActorHeader) !== actor.id)
    throw new TaskError("FORBIDDEN");
  const mode = request.headers.get(weeklyReviewModeHeader) ?? "workspace";
  if (mode !== "workspace" && mode !== "presentation")
    throw new TaskError("INVALID_INPUT");
  return { actor, presenting: mode === "presentation" };
}

export async function GET(request: Request) {
  return taskRoute(async () => {
    const { actor, presenting } = await reviewRequest(request);
    const { db } = await import("../../../server/db");
    const dto = weeklyReviewSchema.parse(
      await readWeeklyReview(
        db,
        actor,
        requestClock(request.headers),
        presenting,
      ),
    );
    if (dto.presenting !== presenting || dto.actorId !== actor.id)
      throw new TaskError("UNAVAILABLE");
    if (request.headers.get(taskSplitCapabilityHeader) === "1")
      return taskJson(dto);
    return taskJson({
      ...dto,
      decisions: dto.decisions.map((task) => ({
        ...task,
        actions: task.actions.filter((action) => action !== "SPLIT"),
      })),
    });
  });
}

export async function POST(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const { actor } = await reviewRequest(request);
    const input = weeklyReviewMutationSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../server/db");
    await submitWeeklyReviewMutation(
      db,
      actor,
      input.data,
      requestClock(request.headers),
    );
    return taskJson({ ok: true });
  });
}
