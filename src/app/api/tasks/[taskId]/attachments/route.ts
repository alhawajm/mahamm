import {
  attachmentFileNameHeader,
  attachmentFileSchema,
  attachmentListSchema,
  attachmentUploadIdHeader,
  attachmentUploadMetadataSchema,
} from "../../../../../lib/attachments";
import { readAttachmentStorage } from "../../../../../server/attachments/storage";
import { readAttachmentBytes } from "../../../../../server/http/attachment-body";
import {
  attachmentActor,
  attachmentRoute,
} from "../../../../../server/http/attachment-route";
import {
  requireTaskOrigin,
  taskId,
  taskJson,
  type TaskRouteContext,
} from "../../../../../server/http/task-route";
import { requestClock } from "../../../../../server/request-clock";
import {
  listAttachments,
  prepareAttachmentUpload,
  uploadAttachment,
} from "../../../../../server/services/attachments";
import { TaskError } from "../../../../../server/services/task-transaction";

export const runtime = "nodejs";

export async function GET(request: Request, context: TaskRouteContext) {
  return attachmentRoute(request, async () => {
    const actor = await attachmentActor(request);
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    const result = await listAttachments(db, actor, id);
    if (readAttachmentStorage())
      return taskJson(attachmentListSchema.parse(result));
    if (result.files.length) throw new TaskError("UNAVAILABLE");
    return taskJson(attachmentListSchema.parse({ canAdd: false, files: [] }));
  });
}

function fileNameFrom(request: Request) {
  try {
    return decodeURIComponent(
      request.headers.get(attachmentFileNameHeader) ?? "",
    );
  } catch {
    throw new TaskError("INVALID_INPUT");
  }
}

export async function POST(request: Request, context: TaskRouteContext) {
  return attachmentRoute(request, async () => {
    requireTaskOrigin(request);
    const actor = await attachmentActor(request);
    const id = await taskId(context);
    const { db } = await import("../../../../../server/db");
    await prepareAttachmentUpload(db, actor, id);
    const storage = readAttachmentStorage();
    if (!storage) throw new TaskError("UNAVAILABLE");
    const metadata = attachmentUploadMetadataSchema.safeParse({
      fileName: fileNameFrom(request),
      declaredMime: request.headers.get("content-type")?.split(";")[0],
      uploadId: request.headers.get(attachmentUploadIdHeader),
    });
    if (!metadata.success) throw new TaskError("INVALID_INPUT");
    const bytes = await readAttachmentBytes(request);
    const result = await uploadAttachment(
      db,
      actor,
      id,
      { ...metadata.data, bytes },
      storage,
      requestClock(request.headers),
    );
    return taskJson(attachmentFileSchema.parse(result), 201);
  });
}
