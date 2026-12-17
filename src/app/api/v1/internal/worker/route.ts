import { NextRequest } from "next/server";
import { processOutboxBatch } from "@/services/worker-service";
import { getInternalWorkerSecret } from "@/lib/env";
import { timingSafeEqualStr } from "@/lib/crypto";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const expected = getInternalWorkerSecret();

    if (!token || !timingSafeEqualStr(token, expected)) {
      return jsonOk({ error: { code: "UNAUTHORIZED", message: "Invalid worker credentials." } }, 401);
    }

    const res = await processOutboxBatch(30);
    return jsonOk(res, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

