import { NextResponse } from "next/server";
import { systemClock } from "../../../../lib/clock";
import {
  PREFERENCE_COOKIES,
  PREFERENCE_COOKIE_MAX_AGE,
  preferencesPatchSchema,
} from "../../../../lib/preferences";
import { getActor } from "../../../../server/auth/auth";
import {
  PreferencesError,
  updateOwnPreferences,
  type PreferencesErrorCode,
} from "../../../../server/services/preferences";

export const runtime = "nodejs";
const maxBodyBytes = 1024;
const errors = {
  INVALID_INPUT: { status: 400, messageKey: "Preferences.errors.invalidInput" },
  UNAUTHENTICATED: {
    status: 401,
    messageKey: "Preferences.errors.unauthenticated",
  },
  FORBIDDEN: { status: 403, messageKey: "Preferences.errors.forbidden" },
  CONFLICT: { status: 409, messageKey: "Preferences.errors.conflict" },
  UNAVAILABLE: { status: 503, messageKey: "Preferences.errors.unavailable" },
} as const;

function failure(
  code: PreferencesErrorCode,
  status: number = errors[code].status,
) {
  return NextResponse.json(
    { error: { code, messageKey: errors[code].messageKey } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

async function readSmallJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new PreferencesError("INVALID_INPUT");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxBodyBytes) {
        await reader.cancel();
        throw new PreferencesError("INVALID_INPUT");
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
  } finally {
    reader.releaseLock();
  }
}

export async function PATCH(request: Request) {
  try {
    const configuredUrl = process.env.AUTH_URL?.trim() || request.url;
    const expected = new URL(configuredUrl);
    if (
      request.headers.get("origin") !== expected.origin ||
      request.headers.get("sec-fetch-site") === "cross-site"
    )
      return failure("FORBIDDEN");
    if (
      request.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() !== "application/json"
    )
      return failure("INVALID_INPUT", 415);
    const contentLength = request.headers.get("content-length");
    if (
      contentLength !== null &&
      (!/^\d+$/.test(contentLength) || Number(contentLength) > maxBodyBytes)
    )
      return failure("INVALID_INPUT", 413);

    let body: unknown;
    try {
      body = await readSmallJson(request);
    } catch {
      return failure("INVALID_INPUT");
    }
    const patch = preferencesPatchSchema.safeParse(body);
    if (!patch.success) return failure("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) return failure("UNAUTHENTICATED");
    const { db } = await import("../../../../server/db");
    const preferences = await updateOwnPreferences(
      db,
      actor,
      patch.data,
      systemClock,
    );
    const response = NextResponse.json(preferences, {
      headers: { "Cache-Control": "no-store" },
    });
    const cookieOptions = {
      path: "/",
      maxAge: PREFERENCE_COOKIE_MAX_AGE,
      sameSite: "lax" as const,
      secure: expected.protocol === "https:",
    };
    response.cookies.set(
      PREFERENCE_COOKIES.locale,
      preferences.locale,
      cookieOptions,
    );
    response.cookies.set(
      PREFERENCE_COOKIES.theme,
      preferences.theme.toLowerCase(),
      cookieOptions,
    );
    return response;
  } catch (error) {
    return failure(
      error instanceof PreferencesError ? error.code : "UNAVAILABLE",
    );
  }
}
