import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import { getStepUpStatus, requestStepUpOtp, verifyStepUpOtp } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("request") }).strict(),
  z.object({ action: z.literal("verify"), code: z.string().regex(/^\d{6}$/, "Enter a 6-digit OTP code.") }).strict(),
]);

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "auth:stepup:status");
    const status = await getStepUpStatus(session);
    return jsonOk(status);
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "auth:stepup");
    const parsed = await parseStrictJson(req, postSchema);
    const ip = getClientIp(req);
    const ua = req.headers.get("user-agent");

    if (parsed.action === "request") {
      const res = await requestStepUpOtp(session, ip, ua);
      return jsonOk(res, 200);
    }

    const res = await verifyStepUpOtp(session, parsed.code, ip, ua);
    return jsonOk({ verified: true, ...res }, 200);
  } catch (err) {
    return handleApiError(err, req);
  }
}
