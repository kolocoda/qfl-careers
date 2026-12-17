import { NextRequest } from "next/server";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError } from "@/lib/http";
import { subscribeSecurityEvents } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Real-time SSE stream for AEGIS dashboard (Phase 6.3F).
 * Pushes new security events and auto-blocks without requiring polling.
 */
export async function GET(req: NextRequest) {
  try {
    await requireStaffRequest(req, { requireAegisView: true }, "aegis:stream");

    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: string, data: unknown) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            // stream closed
          }
        };

        send("connected", { ts: new Date().toISOString() });

        unsubscribe = subscribeSecurityEvents((payload) => {
          send(payload.kind, payload.data);
        });

        heartbeat = setInterval(() => {
          send("heartbeat", { ts: new Date().toISOString() });
        }, 25_000);
      },
      cancel() {
        if (heartbeat) clearInterval(heartbeat);
        if (unsubscribe) unsubscribe();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}
