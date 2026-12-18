import { NextRequest } from "next/server";
import { z } from "zod";
import { createPublicPrivacyRequest, verifyPrivacyRequestByToken } from "@/services/privacy-service";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseStrictJson, parseStrictQuery } from "@/lib/security/input-guard";
import { isIpBlocked } from "@/services/security-events-service";

export const runtime = "nodejs";

const createOrVerifySchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("verify"),
      token: z.string().min(16).max(200),
    })
    .strict(),
  z
    .object({
      action: z.literal("create").optional(),
      type: z.enum(["access", "correction", "withdrawal", "deletion", "human_review"]),
      requesterEmail: z.string().email().max(200),
      requesterName: z.string().max(150).optional(),
      applicationRef: z.string().max(60).optional(),
      details: z.string().min(10).max(2000),
    })
    .strict(),
]);

const createOnlySchema = z
  .object({
    type: z.enum(["access", "correction", "withdrawal", "deletion", "human_review"]),
    requesterEmail: z.string().email().max(200),
    requesterName: z.string().max(150).optional(),
    applicationRef: z.string().max(60).optional(),
    details: z.string().min(10).max(2000),
  })
  .strict();

const verifyOnlySchema = z
  .object({
    action: z.literal("verify"),
    token: z.string().min(16).max(200),
  })
  .strict();

const getQuerySchema = z
  .object({
    verify: z.string().min(1).max(200),
  })
  .strict();

/**
 * Strictly READ-ONLY check so corporate email link-scanners never mutate NDPA request state on GET.
 */
export async function GET(req: NextRequest) {
  try {
    const parsed = parseStrictQuery(req, getQuerySchema);
    if (!parsed.verify) return jsonOk({ requiresConfirmation: false }, 400);
    return jsonOk({
      requiresConfirmation: true,
      message: "Click 'Confirm Verification' to verify this privacy request.",
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    if ((await isIpBlocked(ip)).blocked) {
      return jsonOk(
        { error: { code: "IP_BLOCKED", message: "Access temporarily blocked by security policy." } },
        403
      );
    }
    const rl = checkRateLimit(`privacy:${ip}`, 10, 60_000, {
      ip,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many privacy requests." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const parsed = await parseStrictJson(
      req,
      z.union([verifyOnlySchema, createOnlySchema, createOrVerifySchema])
    );

    if ("action" in parsed && parsed.action === "verify") {
      const res = await verifyPrivacyRequestByToken(parsed.token);
      return jsonOk(res, 200);
    }

    const res = await createPublicPrivacyRequest(parsed as z.infer<typeof createOnlySchema>);
    return jsonOk(res, 200);
  } catch (err) {
    return handleApiError(err, req);
  }
}
