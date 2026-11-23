import { testEmailInput, testEmailResult } from "../../../../lib/test-email";
import { getActor } from "../../../../server/auth/auth";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../server/http/task-route";
import { getMailRuntime } from "../../../../server/notify/mail-runtime";
import { TaskError } from "../../../../server/services/task-transaction";
import { sendOwnTestEmail } from "../../../../server/services/test-email";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return taskRoute(async () => {
    requireTaskOrigin(request);
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const input = testEmailInput.safeParse(await readTaskJson(request));
    if (!input.success || new URL(request.url).search)
      throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    const { status } = await sendOwnTestEmail(
      db,
      actor,
      input.data.actorId,
      getMailRuntime,
    );
    return taskJson(
      testEmailResult.parse({ status }),
      status === "accepted" ? 202 : status === "retryable" ? 503 : 502,
    );
  });
}
