import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import { generatePlatformInsights, listPlatformInsights } from "@/services/intelligence-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:insights:list"
    );
    const insights = await listPlatformInsights(session);
    return jsonOk({ insights });
  } catch (err) {
    return handleApiError(err, req);
  }
}

const postSchema = z.object({
  scheduleType: z.literal("on_demand").default("on_demand"),
});

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:insights:generate"
    );
    const rl = checkRateLimit(`ai_insights:${session.userId}`, 10, 60_000);
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Please wait before regenerating insights." } },
        429
      );
    }
    const parsed = await parseStrictJson(req, postSchema);
    const insight = await generatePlatformInsights(session, parsed.scheduleType);
    return jsonOk({ insight }, 201);
  } catch (err) {
    return handleApiError(err, req);
  }
}
