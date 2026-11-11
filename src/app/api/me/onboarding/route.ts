import { NextResponse } from "next/server";
import { systemClock } from "../../../../lib/clock";
import { getActor } from "../../../../server/auth/auth";
import {
  completeOwnOnboarding,
  onboardingInputSchema,
  OnboardingError,
  type OnboardingErrorCode,
} from "../../../../server/services/onboarding";

export const runtime = "nodejs";
const maxBodyBytes = 1024;
const errors = {
  INVALID_INPUT: { status: 400, messageKey: "Onboarding.errors.invalidInput" },
  UNAUTHENTICATED: {
    status: 401,
    messageKey: "Onboarding.errors.unauthenticated",
  },
  FORBIDDEN: { status: 403, messageKey: "Onboarding.errors.forbidden" },
  CONFLICT: { status: 409, messageKey: "Onboarding.errors.conflict" },
  UNAVAILABLE: { status: 503, messageKey: "Onboarding.errors.unavailable" },
} as const;

function failure(
  code: OnboardingErrorCode,
  status: number = errors[code].status,
) {
  return NextResponse.json(
    { error: { code, messageKey: errors[code].messageKey } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

async function readSmallJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new OnboardingError("INVALID_INPUT");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxBodyBytes) {
        await reader.cancel();
        throw new OnboardingError("INVALID_INPUT");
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

export async function POST(request: Request) {
  try {
    const expected = new URL(process.env.AUTH_URL?.trim() || request.url);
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
    const input = onboardingInputSchema.safeParse(body);
    if (!input.success) return failure("INVALID_INPUT");
    const actor = await getActor();
    if (!actor) return failure("UNAUTHENTICATED");
    const { db } = await import("../../../../server/db");
    const { onboardedAt } = await completeOwnOnboarding(
      db,
      actor,
      input.data,
      systemClock,
    );
    return NextResponse.json(
      { onboardedAt: onboardedAt.toISOString() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return failure(
      error instanceof OnboardingError ? error.code : "UNAVAILABLE",
    );
  }
}
