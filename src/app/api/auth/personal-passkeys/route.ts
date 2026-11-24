import { personalPasskeyRequestSchema } from "../../../../lib/personal-passkeys";
import { auth } from "../../../../server/auth/auth";
import { readAuthEnvironment } from "../../../../server/auth/environment";
import {
  personalChallengeCookie,
  personalChallengeLifetimeSeconds,
} from "../../../../server/auth/personal-passkey-challenge";
import {
  readTaskJson,
  requireTaskOrigin,
  taskJson,
  taskRoute,
} from "../../../../server/http/task-route";
import { requestClock } from "../../../../server/request-clock";
import { preparePersonalPasskey } from "../../../../server/services/personal-passkeys";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return taskRoute(async () => {
    const config = readAuthEnvironment(process.env).personal;
    if (!config) throw new TaskError("NOT_FOUND");
    requireTaskOrigin(request);
    if ((await auth())?.user.id) throw new TaskError("FORBIDDEN");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const input = personalPasskeyRequestSchema.safeParse(
      await readTaskJson(request),
    );
    if (!input.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    const { options, proofCookie } = await preparePersonalPasskey(
      db,
      input.data,
      config,
      requestClock(request.headers),
    );
    const response = taskJson({ options });
    response.cookies.set(personalChallengeCookie, proofCookie, {
      httpOnly: true,
      sameSite: "strict",
      secure: config.origin.startsWith("https://"),
      path: "/api/auth",
      maxAge: personalChallengeLifetimeSeconds,
    });
    return response;
  });
}
