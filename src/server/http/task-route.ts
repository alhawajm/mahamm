import { NextResponse } from "next/server";
import type { Task } from "../../generated/prisma/client";
import { taskDto, taskDtoSchema, taskIdentifierSchema } from "../../lib/tasks";
import { TaskError, type TaskErrorCode } from "../services/tasks";

const maxBodyBytes = 64 * 1024;
const errors = {
  INVALID_INPUT: { status: 400, messageKey: "TaskErrors.invalidInput" },
  UNAUTHENTICATED: { status: 401, messageKey: "TaskErrors.unauthenticated" },
  FORBIDDEN: { status: 403, messageKey: "TaskErrors.forbidden" },
  NOT_FOUND: { status: 404, messageKey: "TaskErrors.notFound" },
  CONFLICT: { status: 409, messageKey: "TaskErrors.conflict" },
  WIP_LIMIT: { status: 409, messageKey: "TaskErrors.wipLimit" },
  UNAVAILABLE: { status: 503, messageKey: "TaskErrors.unavailable" },
} as const;

class TaskRequestError extends TaskError {
  constructor(readonly status: 413 | 415) {
    super("INVALID_INPUT");
  }
}

export type TaskRouteContext = { params: Promise<{ taskId: string }> };

export function taskJson(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function taskResponse(task: Task, status = 200) {
  return taskJson(taskDtoSchema.parse(taskDto(task)), status);
}

/** Unexpected failures are never serialized or logged with task contents. */
export async function taskRoute(handler: () => Promise<NextResponse>) {
  try {
    return await handler();
  } catch (error) {
    const code: TaskErrorCode =
      error instanceof TaskError ? error.code : "UNAVAILABLE";
    return taskJson(
      { error: { code, messageKey: errors[code].messageKey } },
      error instanceof TaskRequestError ? error.status : errors[code].status,
    );
  }
}

export function requireTaskOrigin(request: Request) {
  const expected = new URL(process.env.AUTH_URL?.trim() || request.url);
  if (expected.protocol !== "http:" && expected.protocol !== "https:")
    throw new TaskError("UNAVAILABLE");
  if (
    request.headers.get("origin") !== expected.origin ||
    request.headers.get("sec-fetch-site")?.trim().toLowerCase() === "cross-site"
  )
    throw new TaskError("FORBIDDEN");
}

export async function taskId(context: TaskRouteContext): Promise<string> {
  const result = taskIdentifierSchema.safeParse((await context.params)?.taskId);
  if (!result.success) throw new TaskError("INVALID_INPUT");
  return result.data;
}

/** Count actual bytes as they arrive; Content-Length is only an early limit. */
export async function readTaskJson(request: Request): Promise<unknown> {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new TaskRequestError(415);
  const declared = request.headers.get("content-length");
  if (
    declared !== null &&
    (!/^\d+$/.test(declared) || Number(declared) > maxBodyBytes)
  )
    throw new TaskRequestError(413);
  const reader = request.body?.getReader();
  if (!reader) throw new TaskError("INVALID_INPUT");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxBodyBytes) {
        await reader.cancel().catch(() => undefined);
        throw new TaskRequestError(413);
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
    if (error instanceof TaskRequestError) throw error;
    throw new TaskError("INVALID_INPUT");
  } finally {
    reader.releaseLock();
  }
}
