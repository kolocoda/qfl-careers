import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import { ALLOWED_RESPONDER_ACTIONS } from "@/lib/aegis-playbooks";
import { listSecurityIncidents } from "@/services/aegis-incidents-service";
import {
  getAutoResponderConfig,
  listRecentRemediationActions,
  updateAutoResponderConfig,
} from "@/services/aegis-responder-service";
import { requireStepUp } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateResponderSchema = z
  .object({
    autonomyMode: z.enum(["off", "suggest_only", "auto_low_risk", "auto_low_and_medium"]).optional(),
    killSwitch: z.boolean().optional(),
    hourlyActionCap: z.number().int().min(1).max(200).optional(),
    enabledActions: z
      .object({
        temp_ip_block: z.boolean().optional(),
        tighten_rate_limit: z.boolean().optional(),
        revoke_session: z.boolean().optional(),
        quarantine_upload: z.boolean().optional(),
        temp_form_challenge: z.boolean().optional(),
        temp_account_lock: z.boolean().optional(),
        force_password_reset_and_revoke: z.boolean().optional(),
        suspend_export_capability: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    await requireStaffRequest(req, { requireAegisView: true }, "aegis:incidents:list");
    const [incidents, responderConfig, recentActions] = await Promise.all([
      listSecurityIncidents(60),
      getAutoResponderConfig(),
      listRecentRemediationActions(30),
    ]);

    return jsonOk({
      incidents,
      responderConfig,
      recentActions,
      actionCatalog: Object.values(ALLOWED_RESPONDER_ACTIONS),
      summary: {
        total: incidents.length,
        autoResolved: incidents.filter((i) => i.status === "resolved_auto" || i.status === "contained").length,
        needsManual: incidents.filter((i) => i.status === "needs_manual" || i.status === "open").length,
        criticalOpen: incidents.filter(
          (i) => i.severity === "critical" && (i.status === "open" || i.status === "needs_manual")
        ).length,
      },
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireAegisView: true, requireAegisManage: true },
      "aegis:responder:update"
    );
    await requireStepUp(session, "aegis:responder:update", ip);
    const parsed = await parseStrictJson(req, updateResponderSchema);
    const updated = await updateAutoResponderConfig(
      {
        autonomyMode: parsed.autonomyMode,
        killSwitch: parsed.killSwitch,
        hourlyActionCap: parsed.hourlyActionCap,
        enabledActions: parsed.enabledActions as Record<keyof typeof ALLOWED_RESPONDER_ACTIONS, boolean> | undefined,
      },
      session.userId,
      session.role
    );
    return jsonOk({ responderConfig: updated });
  } catch (err) {
    return handleApiError(err, req);
  }
}
