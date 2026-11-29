import { NextResponse } from "next/server";
import { captureContextDtoSchema } from "../../../../lib/capture-context";
import {
  captureReplayHeaders,
  captureReplayVersionHeader,
} from "../../../../lib/capture-replay";
import { getActor } from "../../../../server/auth/auth";
import { requestClock } from "../../../../server/request-clock";
import { getCaptureContext } from "../../../../server/services/capture-context";
import { TaskError } from "../../../../server/services/task-transaction";

export const runtime = "nodejs";
const errors = {
  INVALID_INPUT: { status: 400, messageKey: "CaptureErrors.invalidInput" },
  UNAUTHENTICATED: { status: 401, messageKey: "CaptureErrors.unauthenticated" },
  FORBIDDEN: { status: 403, messageKey: "CaptureErrors.forbidden" },
  CONFLICT: { status: 409, messageKey: "CaptureErrors.conflict" },
  UNAVAILABLE: { status: 503, messageKey: "CaptureErrors.unavailable" },
} as const;
function json(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(status === 200 ? { [captureReplayVersionHeader]: "1" } : {}),
    },
  });
}
export async function GET(request: Request) {
  try {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    const expected = request.headers.get(captureReplayHeaders.actor);
    if (expected !== null && expected !== actor.id)
      throw new TaskError("FORBIDDEN");
    if (new URL(request.url).searchParams.size)
      throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../server/db");
    return json(
      captureContextDtoSchema.parse(
        await getCaptureContext(db, actor, requestClock(request.headers)),
      ),
    );
  } catch (error) {
    const code =
      error instanceof TaskError && Object.hasOwn(errors, error.code)
        ? (error.code as keyof typeof errors)
        : "UNAVAILABLE";
    return json(
      { error: { code, messageKey: errors[code].messageKey } },
      errors[code].status,
    );
  }
}
