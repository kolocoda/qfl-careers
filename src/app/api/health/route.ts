import { NextResponse } from "next/server";
import { rawQuery } from "@/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Lightweight production health probe (Phase 5).
 * Returns minimal operational status without leaking internal versions, stack traces, or host info.
 */
export async function GET() {
  const started = Date.now();
  try {
    await rawQuery("SELECT 1 AS ok");
    return NextResponse.json(
      {
        status: "ok",
        database: "reachable",
        latencyMs: Date.now() - started,
        timestamp: new Date().toISOString(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      {
        status: "degraded",
        database: "unreachable",
        timestamp: new Date().toISOString(),
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
