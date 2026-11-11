import { NextResponse } from "next/server";
import { getHealth, type HealthStatus } from "../../../server/services/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  let health: HealthStatus = { status: "unavailable" };
  try {
    const { db } = await import("../../../server/db");
    health = await getHealth(db);
  } catch {
    // Missing configuration and connection errors have the same public response.
  }
  return NextResponse.json(health, {
    status: health.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
