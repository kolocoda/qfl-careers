import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { securityEvents, type SecuritySeverity } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import { DomainError } from "@/services/jobs-service";
import {
  analyzeAndRespondToThreatWithAi,
  getAiDefenseConfig,
  listAiDefenseLogs,
  updateAiDefenseConfig,
} from "@/services/aegis-ai-defense-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_config"),
    enabled: z.boolean().optional(),
    modelId: z.string().min(1).max(60).optional(),
    autoBlockConfidenceMin: z.number().int().min(50).max(100).optional(),
  }),
  z.object({
    action: z.literal("analyze_event"),
    eventId: z.string().min(1),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    await requireStaffRequest(req, { requireAegisView: true }, "aegis:ai_defense:view");
    const [cfg, logs] = await Promise.all([
      getAiDefenseConfig(),
      listAiDefenseLogs(40),
    ]);
    return jsonOk({
      config: cfg.config,
      providerModelId: cfg.providerModelId,
      modelDisplayName: cfg.modelDisplayName,
      items: logs,
      stats: {
        totalDecisions: logs.length,
        autoBlockedCount: logs.filter((l) => l.autoExecuted).length,
        avgLatencyMs:
          logs.length > 0
            ? Math.round(logs.reduce((s, l) => s + l.latencyMs, 0) / logs.length)
            : 0,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireAegisView: true, requireAegisManage: true },
      "aegis:ai_defense:manage"
    );
    const parsed = await parseStrictJson(req, postSchema);

    if (parsed.action === "update_config") {
      const updated = await updateAiDefenseConfig({
        enabled: parsed.enabled,
        modelId: parsed.modelId,
        autoBlockConfidenceMin: parsed.autoBlockConfidenceMin,
        actorId: session.userId,
        actorRole: session.role,
      });
      return jsonOk({ config: updated });
    }

    const db = await getDb();
    const rows = await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.id, parsed.eventId))
      .limit(1);
    const ev = rows[0];
    if (!ev) throw new DomainError(404, "EVENT_NOT_FOUND", "Security event not found.");

    const decision = await analyzeAndRespondToThreatWithAi({
      eventId: ev.id,
      ip: ev.ip,
      type: ev.type,
      severity: ev.severity as SecuritySeverity,
      method: ev.method,
      path: ev.path,
      matchedRule: ev.matchedRule,
      payloadExcerpt: ev.payloadExcerpt,
      userAgent: ev.userAgent,
      count: ev.count,
      forceRun: true,
      actorUserId: session.userId,
    });

    return jsonOk({ decision }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
