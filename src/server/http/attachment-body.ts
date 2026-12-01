import { attachmentByteLimit } from "../../lib/attachments";
import { JsonRequestError } from "./json-request";

export async function readAttachmentBytes(request: Request): Promise<Buffer> {
  const contentLength = request.headers.get("content-length");
  const declared = contentLength === null ? null : Number(contentLength);
  if (contentLength !== null && !/^\d+$/u.test(contentLength))
    throw new JsonRequestError("INVALID_INPUT");
  if (declared !== null && declared > attachmentByteLimit) {
    throw new JsonRequestError("INVALID_INPUT", 413);
  }

  const reader = request.body?.getReader();
  if (!reader) {
    if (declared === 0) return Buffer.alloc(0);
    throw new JsonRequestError("INVALID_INPUT");
  }

  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > attachmentByteLimit) {
        await reader.cancel().catch(() => undefined);
        throw new JsonRequestError("INVALID_INPUT", 413);
      }
      if (declared !== null && length > declared) {
        await reader.cancel().catch(() => undefined);
        throw new JsonRequestError("INVALID_INPUT");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (declared !== null && declared !== length)
    throw new JsonRequestError("INVALID_INPUT");
  return Buffer.concat(chunks, length);
}
