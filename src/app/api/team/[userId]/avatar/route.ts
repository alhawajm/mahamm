import { NextResponse } from "next/server";
import { taskIdentifierSchema } from "../../../../../lib/tasks";
import { getActor } from "../../../../../server/auth/auth";
import { taskRoute } from "../../../../../server/http/task-route";
import { getProfilePhoto } from "../../../../../server/services/profile-photos";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export function GET(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  return taskRoute(async () => {
    const actor = await getActor();
    if (!actor) throw new TaskError("UNAUTHENTICATED");
    if (new URL(request.url).search) throw new TaskError("INVALID_INPUT");
    const id = taskIdentifierSchema.safeParse((await context.params).userId);
    if (!id.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../server/db");
    const photo = await getProfilePhoto(db, actor, id.data);
    if (!photo) throw new TaskError("NOT_FOUND");
    return new NextResponse(new Uint8Array(photo), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  });
}
