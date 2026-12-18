import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { getSecurityAlertFallbackEmail, isSecurityEmailDryRun } from "@/lib/env";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { maskAccountIdentifier } from "@/lib/security/email-defang";
import { parseStrictJson } from "@/lib/security/input-guard";
import {
  getAegisNotificationConfig,
  listSecurityNotificationsLog,
  resolveAlertRecipients,
  updateAegisNotificationConfig,
} from "@/services/aegis-incidents-service";
import { recordChainedAuditLog } from "@/services/security-events-service";
import { requireStepUp } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const postSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("update_global"),
      cooldownMinutes: z.number().int().min(1).max(180).optional(),
      stormThresholdCount: z.number().int().min(2).max(50).optional(),
      stormWindowMinutes: z.number().int().min(1).max(60).optional(),
      extraEmails: z.array(z.string().email().max(200)).max(10).optional(),
      webhookUrl: z.string().max(400).optional(),
      enabledTemplates: z
        .object({
          aegis_auto_resolved: z.boolean().optional(),
          aegis_storm_digest: z.boolean().optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("update_personal"),
      aegisNotifyT2AutoResolved: z.boolean(),
      aegisNotifyT4Digest: z.boolean(),
    })
    .strict(),
]);

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireAegisView: true },
      "aegis:notifications:view"
    );
    const db = await getDb();
    const [config, recipientPreview, notifications, userRows] = await Promise.all([
      getAegisNotificationConfig(),
      resolveAlertRecipients("aegis_critical_alert"),
      listSecurityNotificationsLog(50),
      db
        .select({
          aegisNotifyT2AutoResolved: users.aegisNotifyT2AutoResolved,
          aegisNotifyT4Digest: users.aegisNotifyT4Digest,
        })
        .from(users)
        .where(eq(users.id, session.userId))
        .limit(1),
    ]);

    return jsonOk({
      config,
      dryRunEnabled: isSecurityEmailDryRun(),
      fallbackEmailMasked: getSecurityAlertFallbackEmail()
        ? maskAccountIdentifier(getSecurityAlertFallbackEmail())
        : null,
      activeAdminRecipients: recipientPreview.recipients.map((r) => ({
        name: r.name,
        emailMasked: maskAccountIdentifier(r.email),
        source: r.source,
      })),
      personalPreferences: {
        aegisNotifyT2AutoResolved: userRows[0]?.aegisNotifyT2AutoResolved ?? true,
        aegisNotifyT4Digest: userRows[0]?.aegisNotifyT4Digest ?? true,
      },
      notifications,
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
      "aegis:notifications:update"
    );
    const parsed = await parseStrictJson(req, postSchema, {
      skipInjectionScanFields: ["webhookUrl"],
    });

    if (parsed.action === "update_personal") {
      const db = await getDb();
      await db
        .update(users)
        .set({
          aegisNotifyT2AutoResolved: parsed.aegisNotifyT2AutoResolved,
          aegisNotifyT4Digest: parsed.aegisNotifyT4Digest,
          updatedAt: new Date(),
        })
        .where(eq(users.id, session.userId));
      await recordChainedAuditLog({
        actorId: session.userId,
        actorRole: session.role,
        action: "aegis:notification_personal_prefs",
        entityType: "user",
        entityId: session.userId,
        metadata: {
          t2: parsed.aegisNotifyT2AutoResolved,
          t4: parsed.aegisNotifyT4Digest,
        },
        ipAddress: ip,
      });
      return jsonOk({ ok: true });
    }

    await requireStepUp(session, "aegis:notifications:update_global", ip);
    const updated = await updateAegisNotificationConfig(
      {
        cooldownMinutes: parsed.cooldownMinutes,
        stormThresholdCount: parsed.stormThresholdCount,
        stormWindowMinutes: parsed.stormWindowMinutes,
        extraEmails: parsed.extraEmails,
        webhookUrl: parsed.webhookUrl,
        enabledTemplates: parsed.enabledTemplates
          ? {
              aegis_critical_alert: true,
              aegis_manual_action: true,
              aegis_auto_resolved: parsed.enabledTemplates.aegis_auto_resolved ?? true,
              aegis_storm_digest: parsed.enabledTemplates.aegis_storm_digest ?? true,
            }
          : undefined,
      },
      session.userId
    );
    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "aegis:notification_settings_update",
      entityType: "aegis_settings",
      entityId: "aegis_notifications",
      metadata: {
        cooldownMinutes: updated.cooldownMinutes,
        stormThresholdCount: updated.stormThresholdCount,
        extraEmailsCount: updated.extraEmails.length,
        hasWebhook: Boolean(updated.webhookUrl),
      },
      ipAddress: ip,
    });
    return jsonOk({ config: updated });
  } catch (err) {
    return handleApiError(err, req);
  }
}
