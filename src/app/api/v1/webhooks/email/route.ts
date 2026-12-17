import { NextRequest } from "next/server";
import { handleEmailWebhook } from "@/lib/email";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get("x-qfl-webhook-signature") || req.headers.get("svix-signature");

    try {
      const result = await handleEmailWebhook(rawBody, signature);
      return jsonOk(result, 200);
    } catch (e) {
      if (e instanceof Error && e.message === "INVALID_WEBHOOK_SIGNATURE") {
        return jsonOk({ error: { code: "INVALID_SIGNATURE", message: "Invalid webhook signature." } }, 401);
      }
      throw e;
    }
  } catch (err) {
    return handleApiError(err);
  }
}

