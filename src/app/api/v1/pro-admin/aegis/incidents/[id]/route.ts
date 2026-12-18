import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import {
  getSecurityIncidentDetail,
  updateIncidentStatusManual,
} from "@/services/aegis-incidents-service";
import {
  approveProposedRemediationAction,
  rollbackRemediationAction,
} from "@/services/aegis-responder-service";
import { recordChainedAuditLog } from "@/services/security-events-service";
import { requireStepUp } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const postSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("rollback_action"),
      actionId: z.string().min(1).max(80),
    })
    .strict(),
  z
    .object({
      action: z.literal("approve_action"),
      actionId: z.string().min(1).max(80),
    })
    .strict(),
  z
    .object({
      action: z.literal("set_status"),
      status: z.enum(["resolved_manual", "false_positive", "contained", "needs_manual"]),
    })
    .strict(),
]);

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireStaffRequest(req, { requireAegisView: true }, "aegis:incident:detail");
    const { id } = await context.params;
    const detail = await getSecurityIncidentDetail(id);
    if (!detail) {
      return jsonOk({ error: { code: "NOT_FOUND", message: "Security incident not found." } }, 404);
    }
    return jsonOk(detail);
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const ip = getClientIp(req);
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireAegisView: true, requireAegisManage: true },
      "aegis:incident:mutate"
    );
    const { id } = await context.params;
    const parsed = await parseStrictJson(req, postSchema);

    if (parsed.action === "rollback_action") {
      await requireStepUp(session, "aegis:remediation:rollback", ip);
      const res = await rollbackRemediationAction({
        actionId: parsed.actionId,
        actorId: session.userId,
        actorRole: session.role,
        ipAddress: ip,
      });
      return jsonOk(res);
    }

    if (parsed.action === "approve_action") {
      await requireStepUp(session, "aegis:remediation:approve", ip);
      const res = await approveProposedRemediationAction({
        actionId: parsed.actionId,
        actorId: session.userId,
        actorRole: session.role,
        ipAddress: ip,
      });
      return jsonOk({ executed: res });
    }

    const updated = await updateIncidentStatusManual({
      incidentId: id,
      status: parsed.status,
      actorId: session.userId,
      actorRole: session.role,
    });
    if (!updated) {
      return jsonOk({ error: { code: "NOT_FOUND", message: "Security incident not found." } }, 404);
    }
    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: `aegis:incident_${parsed.status}`,
      entityType: "security_incident",
      entityId: id,
      metadata: { status: parsed.status },
      ipAddress: ip,
    });
    return jsonOk({ incident: updated });
  } catch (err) {
    return handleApiError(err, req);
  }
}
