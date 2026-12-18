import { NextRequest } from "next/server";
import { z } from "zod";
import { AuthError, requireStaffRequest } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { getAiRateLimitPerMin } from "@/lib/env";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import { logSecurityError } from "@/lib/security/logger";
import { streamIntelligenceTurn } from "@/services/intelligence-service";
import { DomainError } from "@/services/jobs-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const messageSchema = z.object({
  content: z.string().min(1).max(8000),
  modelId: z.string().min(1).max(60).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: conversationId } = await context.params;
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:chat:send"
    );

    const ip = getClientIp(req);
    const rl = checkRateLimit(`ai_chat:${session.userId}`, getAiRateLimitPerMin(), 60_000, {
      ip,
      userId: session.userId,
      path: req.nextUrl.pathname,
      method: "POST",
    });
    if (!rl.allowed) {
      return jsonOk(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Too many AI requests. Please wait a moment before sending another prompt.",
          },
        },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const parsed = await parseStrictJson(req, messageSchema, {
      skipInjectionScanFields: ["content"],
    });
    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      async start(controller) {
        const sendEvent = (event: string, data: unknown) => {
          try {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
            );
          } catch {
            // Stream closed by client
          }
        };

        try {
          await streamIntelligenceTurn({
            conversationId,
            userContent: parsed.content,
            modelId: parsed.modelId,
            session,
            signal: req.signal,
            emit: sendEvent,
          });
        } catch (err) {
          if (!(err instanceof DomainError) && !(err instanceof AuthError)) {
            logSecurityError("intelligence_stream_error", err, { conversationId, userId: session.userId });
          }
          const message =
            err instanceof DomainError || err instanceof AuthError
              ? err.message
              : "Intelligence request failed.";
          const code =
            err instanceof DomainError || err instanceof AuthError ? err.code : "AI_ERROR";
          sendEvent("error", { code, message });
        } finally {
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
