import { NextResponse } from "next/server";
import type { z } from "zod";
import { projectIdentifierSchema } from "../../lib/projects";
import { getActor } from "../auth/auth";
import {
  ProjectError,
  type ProjectErrorCode,
} from "../services/project-transaction";
import { JsonRequestError } from "./json-request";

export {
  readBoundedJson as readProjectJson,
  requireJsonOrigin as requireProjectOrigin,
} from "./json-request";
export type ProjectRouteContext = { params: Promise<{ projectId: string }> };
const errors = {
  INVALID_INPUT: { status: 400, messageKey: "ProjectErrors.invalidInput" },
  UNAUTHENTICATED: { status: 401, messageKey: "ProjectErrors.unauthenticated" },
  FORBIDDEN: { status: 403, messageKey: "ProjectErrors.forbidden" },
  NOT_FOUND: { status: 404, messageKey: "ProjectErrors.notFound" },
  CONFLICT: { status: 409, messageKey: "ProjectErrors.conflict" },
  UNAVAILABLE: { status: 503, messageKey: "ProjectErrors.unavailable" },
} as const;
export function projectJson(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
export async function projectRoute(handler: () => Promise<NextResponse>) {
  try {
    return await handler();
  } catch (error) {
    const code: ProjectErrorCode =
      error instanceof ProjectError || error instanceof JsonRequestError
        ? error.code
        : "UNAVAILABLE";
    return projectJson(
      { error: { code, messageKey: errors[code].messageKey } },
      error instanceof JsonRequestError && error.status
        ? error.status
        : errors[code].status,
    );
  }
}
export async function projectActor() {
  const actor = await getActor();
  if (!actor) throw new ProjectError("UNAUTHENTICATED");
  return actor;
}
export async function projectParam(context: ProjectRouteContext) {
  const parsed = projectIdentifierSchema.safeParse(
    (await context.params)?.projectId,
  );
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  return parsed.data;
}
export function projectInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ProjectError("INVALID_INPUT");
  return parsed.data;
}
/** Reject unknown/duplicate keys instead of silently ignoring invalid filters. */
export function projectSearch(request: Request): Record<string, unknown> {
  const parameters = new URL(request.url).searchParams;
  const value: Record<string, unknown> = Object.create(null);
  for (const [key, entry] of parameters) {
    if (Object.hasOwn(value, key)) throw new ProjectError("INVALID_INPUT");
    if (key === "mine" || key === "blocked") {
      if (entry !== "true" && entry !== "false")
        throw new ProjectError("INVALID_INPUT");
      value[key] = entry === "true";
    } else value[key] = entry;
  }
  return value;
}
