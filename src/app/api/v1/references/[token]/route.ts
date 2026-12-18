import { NextRequest } from "next/server";
import { z } from "zod";
import { getRefereeQuestionnaire, submitRefereeResponse } from "@/services/application-ops-service";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseStrictJson } from "@/lib/security/input-guard";
import { isIpBlocked } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const responseSchema = z
  .object({
    declined: z.boolean(),
    declineReason: z.string().max(1000).optional(),
    relationshipConfirmed: z.string().max(300).optional(),
    workedTogetherDates: z.string().max(200).optional(),
    rolePerformanceSummary: z.string().max(4000).optional(),
    strengths: z.string().max(2000).optional(),
    concerns: z.string().max(2000).optional(),
    wouldRehire: z.enum(["yes", "with_reservations", "no", "unable_to_say"]).optional(),
  })
  .strict();

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const ip = getClientIp(req);
    if ((await isIpBlocked(ip)).blocked) {
      return jsonOk({ error: { code: "IP_BLOCKED", message: "Access temporarily blocked by security policy." } }, 403);
    }
    const rl = checkRateLimit(`ref_get:${ip}`, 30, 60_000, { ip, path: req.nextUrl.pathname, method: "GET" });
    if (!rl.allowed) {
      return jsonOk({ error: { code: "RATE_LIMITED", message: "Too many requests." } }, 429, {
        "Retry-After": String(rl.retryAfterSeconds),
      });
    }

    const { token } = await context.params;
    const data = await getRefereeQuestionnaire(token);
    if (!data) {
      return jsonOk({ error: { code: "NOT_FOUND", message: "Reference link not found." } }, 404);
    }
    return jsonOk(data, 200, { "Cache-Control": "private, no-store" });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const ip = getClientIp(req);
    if ((await isIpBlocked(ip)).blocked) {
      return jsonOk({ error: { code: "IP_BLOCKED", message: "Access temporarily blocked by security policy." } }, 403);
    }
    const rl = checkRateLimit(`ref_post:${ip}`, 15, 60_000, { ip, path: req.nextUrl.pathname, method: "POST" });
    if (!rl.allowed) {
      return jsonOk({ error: { code: "RATE_LIMITED", message: "Too many requests." } }, 429, {
        "Retry-After": String(rl.retryAfterSeconds),
      });
    }

    const { token } = await context.params;
    const parsed = await parseStrictJson(req, responseSchema, {
      skipInjectionScanFields: ["declineReason", "rolePerformanceSummary", "strengths", "concerns"],
    });
    const res = await submitRefereeResponse(token, parsed);
    return jsonOk(res, 200, { "Cache-Control": "private, no-store" });
  } catch (err) {
    return handleApiError(err, req);
  }
}

