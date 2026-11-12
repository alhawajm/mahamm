import { NextResponse } from "next/server";
import type { Task } from "../../generated/prisma/client";
import { taskDto, taskDtoSchema, taskIdentifierSchema } from "../../lib/tasks";
import { TaskError, type TaskErrorCode } from "../services/tasks";
import { JsonRequestError } from "./json-request";
export {
  readBoundedJson as readTaskJson,
  requireJsonOrigin as requireTaskOrigin,
} from "./json-request";

const errors = {
  INVALID_INPUT: { status: 400, messageKey: "TaskErrors.invalidInput" },
  UNAUTHENTICATED: { status: 401, messageKey: "TaskErrors.unauthenticated" },
  FORBIDDEN: { status: 403, messageKey: "TaskErrors.forbidden" },
  NOT_FOUND: { status: 404, messageKey: "TaskErrors.notFound" },
  CONFLICT: { status: 409, messageKey: "TaskErrors.conflict" },
  WIP_LIMIT: { status: 409, messageKey: "TaskErrors.wipLimit" },
  UNAVAILABLE: { status: 503, messageKey: "TaskErrors.unavailable" },
} as const;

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
      error instanceof TaskError || error instanceof JsonRequestError
        ? error.code
        : "UNAVAILABLE";
    return taskJson(
      { error: { code, messageKey: errors[code].messageKey } },
      error instanceof JsonRequestError && error.status
        ? error.status
        : errors[code].status,
    );
  }
}

export async function taskId(context: TaskRouteContext): Promise<string> {
  const result = taskIdentifierSchema.safeParse((await context.params)?.taskId);
  if (!result.success) throw new TaskError("INVALID_INPUT");
  return result.data;
}
