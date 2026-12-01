import { NextResponse } from "next/server";
import { taskIdentifierSchema } from "../../../../../../lib/tasks";
import {
  attachmentActor,
  attachmentRoute,
} from "../../../../../../server/http/attachment-route";
import {
  requireTaskOrigin,
  taskId,
} from "../../../../../../server/http/task-route";
import { requestClock } from "../../../../../../server/request-clock";
import { deleteAttachment } from "../../../../../../server/services/attachments";
import { TaskError } from "../../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ taskId: string; attachmentId: string }> },
) {
  return attachmentRoute(request, async () => {
    requireTaskOrigin(request);
    const actor = await attachmentActor(request);
    const id = await taskId(context);
    const attachment = taskIdentifierSchema.safeParse(
      (await context.params).attachmentId,
    );
    if (!attachment.success) throw new TaskError("INVALID_INPUT");
    const { db } = await import("../../../../../../server/db");
    await deleteAttachment(
      db,
      actor,
      id,
      attachment.data,
      requestClock(request.headers),
    );
    return new NextResponse(null, { status: 204 });
  });
}
