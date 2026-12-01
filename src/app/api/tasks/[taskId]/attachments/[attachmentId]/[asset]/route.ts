import { NextResponse } from "next/server";
import { taskIdentifierSchema } from "../../../../../../../lib/tasks";
import { readAttachmentStorage } from "../../../../../../../server/attachments/storage";
import {
  attachmentDisposition,
  checkAttachmentTicket,
  issueAttachmentTicket,
} from "../../../../../../../server/attachments/ticket";
import { readAuthEnvironment } from "../../../../../../../server/auth/environment";
import {
  attachmentActor,
  attachmentRoute,
} from "../../../../../../../server/http/attachment-route";
import { taskId } from "../../../../../../../server/http/task-route";
import { requestClock } from "../../../../../../../server/request-clock";
import { readAttachmentAsset } from "../../../../../../../server/services/attachments";
import {
  TaskError,
  taskInstant,
} from "../../../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: {
    params: Promise<{ taskId: string; attachmentId: string; asset: string }>;
  },
) {
  return attachmentRoute(request, async () => {
    const actor = await attachmentActor(request);
    const id = await taskId(context);
    const { attachmentId, asset } = await context.params;
    if (
      !taskIdentifierSchema.safeParse(attachmentId).success ||
      (asset !== "download" && asset !== "thumbnail")
    )
      throw new TaskError("NOT_FOUND");

    const secret = readAuthEnvironment(process.env).secret;
    const storage = readAttachmentStorage();
    if (!secret || !storage) throw new TaskError("UNAVAILABLE");
    const url = new URL(request.url);
    const [ticket] = url.searchParams.getAll("ticket");
    const audience = {
      actorId: actor.id,
      taskId: id,
      attachmentId,
      asset,
    } satisfies Parameters<typeof issueAttachmentTicket>[1];
    const now = taskInstant(requestClock(request.headers));
    if (
      url.searchParams.size > (ticket === undefined ? 0 : 1) ||
      (ticket !== undefined &&
        !checkAttachmentTicket(secret, audience, ticket, now))
    )
      throw new TaskError("NOT_FOUND");

    const { db } = await import("../../../../../../../server/db");
    const variant = asset === "download" ? "original" : "thumbnail";
    const attachment = await readAttachmentAsset(
      db,
      actor,
      id,
      attachmentId,
      variant,
    );
    if (ticket === undefined) {
      url.searchParams.set(
        "ticket",
        issueAttachmentTicket(secret, audience, now),
      );
      return new NextResponse(null, {
        status: 307,
        headers: { Location: url.pathname + url.search },
      });
    }

    const object = await storage.get(attachment.storageKey);
    if (!object) throw new TaskError("NOT_FOUND");
    try {
      // The bucket can take time to open a stream while task access changes.
      const current = await readAttachmentAsset(
        db,
        actor,
        id,
        attachmentId,
        variant,
      );
      if (current.storageKey !== attachment.storageKey)
        throw new TaskError("NOT_FOUND");
      if (current.size !== null && current.size !== object.size)
        throw new TaskError("UNAVAILABLE");
    } catch (error) {
      await object.body.cancel().catch(() => undefined);
      throw error;
    }

    const headers = new Headers({
      "Content-Type":
        asset === "download" ? "application/octet-stream" : "image/jpeg",
      "Content-Length": String(object.size),
    });
    if (asset === "download")
      headers.set(
        "Content-Disposition",
        attachmentDisposition(attachment.fileName),
      );
    return new NextResponse(object.body, { headers });
  });
}
