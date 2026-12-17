import { NextRequest } from "next/server";
import { z } from "zod";
import { SECURITY_EVENT_TYPES } from "@/db/schema";
import { timingSafeEqualStr } from "@/lib/crypto";
import { getInternalWorkerSecret } from "@/lib/env";
import { handleApiError, jsonOk } from "@/lib/http";
import { emitSecurityEvent } from "@/services/security-events-service";

export const runtime = "nodejs";

const ingestSchema = z
  .object({
    type: z.enum(SECURITY_EVENT_TYPES),
    severity: z.enum(["low", "medium", "high", "critical"]).optional(),
    ip: z.string().min(1).max(64),
    method: z.string().max(12).nullable().optional(),
    path: z.string().max(256).nullable().optional(),
    userAgent: z.string().max(256).nullable().optional(),
    matchedRule: z.string().max(120).nullable().optional(),
    payloadExcerpt: z.string().max(512).nullable().optional(),
    immediateBlock: z.boolean().optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const expected = getInternalWorkerSecret();
    if (!token || !timingSafeEqualStr(token, expected)) {
      return jsonOk({ error: { code: "UNAUTHORIZED", message: "Forbidden." } }, 401);
    }

    const parsed = ingestSchema.parse(await req.json());
    emitSecurityEvent(parsed);
    return jsonOk({ accepted: true }, 202);
  } catch (err) {
    return handleApiError(err, req);
  }
}
