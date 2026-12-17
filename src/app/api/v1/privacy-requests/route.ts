import { NextRequest } from "next/server";
import { z } from "zod";
import { createPublicPrivacyRequest, verifyPrivacyRequestByToken } from "@/services/privacy-service";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const createSchema = z.object({
  type: z.enum(["access", "correction", "withdrawal", "deletion", "human_review"]),
  requesterEmail: z.string().email().max(200),
  requesterName: z.string().max(150).optional(),
  applicationRef: z.string().max(60).optional(),
  details: z.string().min(10).max(2000),
});

const verifySchema = z.object({
  action: z.literal("verify"),
  token: z.string().min(16).max(200),
});

/**
 * Strictly READ-ONLY check so corporate email link-scanners never mutate NDPA request state on GET.
 */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("verify") || "";
  if (!token) return jsonOk({ requiresConfirmation: false }, 400);
  return jsonOk({
    requiresConfirmation: true,
    message: "Click 'Confirm Verification' to verify this privacy request.",
  });
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`privacy:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many privacy requests." } },
        429
      );
    }

    const body = await req.json();
    if (body && typeof body === "object" && body.action === "verify") {
      const parsed = verifySchema.parse(body);
      const res = await verifyPrivacyRequestByToken(parsed.token);
      return jsonOk(res, 200);
    }

    const parsed = createSchema.parse(body);
    const res = await createPublicPrivacyRequest(parsed);
    return jsonOk(res, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
