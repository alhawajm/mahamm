export class JsonRequestError extends Error {
  constructor(
    readonly code: "INVALID_INPUT" | "FORBIDDEN" | "UNAVAILABLE",
    readonly status?: 413 | 415,
  ) {
    super(code);
    this.name = "JsonRequestError";
  }
}

export function requireJsonOrigin(request: Request) {
  const expected = new URL(process.env.AUTH_URL?.trim() || request.url);
  if (expected.protocol !== "http:" && expected.protocol !== "https:")
    throw new JsonRequestError("UNAVAILABLE");
  if (
    request.headers.get("origin") !== expected.origin ||
    request.headers.get("sec-fetch-site")?.trim().toLowerCase() === "cross-site"
  )
    throw new JsonRequestError("FORBIDDEN");
}

/** Shared transport guard: actual UTF-8 bytes, not an untrusted Content-Length. */
export async function readBoundedJson(request: Request): Promise<unknown> {
  const maxBodyBytes = 64 * 1024;
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new JsonRequestError("INVALID_INPUT", 415);
  const declared = request.headers.get("content-length");
  if (
    declared !== null &&
    (!/^\d+$/.test(declared) || Number(declared) > maxBodyBytes)
  )
    throw new JsonRequestError("INVALID_INPUT", 413);
  const reader = request.body?.getReader();
  if (!reader) throw new JsonRequestError("INVALID_INPUT");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxBodyBytes) {
        await reader.cancel().catch(() => undefined);
        throw new JsonRequestError("INVALID_INPUT", 413);
      }
      chunks.push(chunk.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof JsonRequestError) throw error;
    throw new JsonRequestError("INVALID_INPUT");
  } finally {
    reader.releaseLock();
  }
}
