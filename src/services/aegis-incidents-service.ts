import { and, desc, eq, gte, inArray, isNotNull, like, sql } from "drizzle-orm";
import { getDb, withTransaction } from "@/db/client";
import {
  aegisSettings,
  emailMessages,
  outbox,
  securityEvents,
  securityIncidents,
  securityRemediationActions,
  users,
  type SecurityEventType,
  type SecurityIncidentOutcome,
  type SecurityIncidentStatus,
  type SecuritySeverity,
} from "@/db/schema";
import { newId } from "@/lib/crypto";
import {
  getAppOrigin,
  getSecurityAlertFallbackEmail,
} from "@/lib/env";
import {
  renderAegisAutoResolvedEmail,
  renderAegisCriticalAlertEmail,
  renderAegisManualActionEmail,
  renderAegisStormDigestEmail,
  type AegisEmailTemplateName,
  type RecordedActionSummary,
} from "@/lib/aegis-email-templates";
import {
  ALLOWED_RESPONDER_ACTIONS,
  buildPlaybookGuidance,
  getThreatPlaybook,
  type ResponderActionType,
} from "@/lib/aegis-playbooks";
import {
  maskAccountIdentifier,
  sanitizeEmailAttackerField,
} from "@/lib/security/email-defang";
import { isSafePublicHttpsUrl } from "@/lib/security/url-safety";
import { scheduleLocalWorkerDrain } from "./worker-service";

const INCIDENT_CORRELATION_WINDOW_MS = 15 * 60 * 1000;
const INCIDENT_SEQ_LOCK_KEY = 42081001;

export interface AegisNotificationConfig {
  cooldownMinutes: number;
  stormThresholdCount: number;
  stormWindowMinutes: number;
  extraEmails: string[];
  webhookUrl: string;
  enabledTemplates: {
    aegis_critical_alert: boolean;
    aegis_auto_resolved: boolean;
    aegis_manual_action: boolean;
    aegis_storm_digest: boolean;
  };
}

export const DEFAULT_NOTIFICATION_CONFIG: AegisNotificationConfig = {
  cooldownMinutes: 15,
  stormThresholdCount: 5,
  stormWindowMinutes: 10,
  extraEmails: [],
  webhookUrl: "",
  enabledTemplates: {
    aegis_critical_alert: true,
    aegis_auto_resolved: true,
    aegis_manual_action: true,
    aegis_storm_digest: true,
  },
};

export async function getAegisNotificationConfig(): Promise<AegisNotificationConfig> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(aegisSettings)
    .where(eq(aegisSettings.key, "aegis_notifications"))
    .limit(1);
  const raw = (rows[0]?.value || {}) as Partial<AegisNotificationConfig>;
  return {
    cooldownMinutes:
      typeof raw.cooldownMinutes === "number" && raw.cooldownMinutes >= 1 && raw.cooldownMinutes <= 180
        ? Math.round(raw.cooldownMinutes)
        : DEFAULT_NOTIFICATION_CONFIG.cooldownMinutes,
    stormThresholdCount:
      typeof raw.stormThresholdCount === "number" && raw.stormThresholdCount >= 2 && raw.stormThresholdCount <= 50
        ? Math.round(raw.stormThresholdCount)
        : DEFAULT_NOTIFICATION_CONFIG.stormThresholdCount,
    stormWindowMinutes:
      typeof raw.stormWindowMinutes === "number" && raw.stormWindowMinutes >= 1 && raw.stormWindowMinutes <= 60
        ? Math.round(raw.stormWindowMinutes)
        : DEFAULT_NOTIFICATION_CONFIG.stormWindowMinutes,
    extraEmails: Array.isArray(raw.extraEmails)
      ? raw.extraEmails.map((e) => String(e).trim().toLowerCase()).filter((e) => e.includes("@")).slice(0, 10)
      : [],
    webhookUrl: typeof raw.webhookUrl === "string" ? raw.webhookUrl.trim() : "",
    enabledTemplates: {
      // T1 and T3 are always enabled globally for critical safety
      aegis_critical_alert: true,
      aegis_auto_resolved: raw.enabledTemplates?.aegis_auto_resolved !== false,
      aegis_manual_action: true,
      aegis_storm_digest: raw.enabledTemplates?.aegis_storm_digest !== false,
    },
  };
}

export async function updateAegisNotificationConfig(
  patch: Partial<AegisNotificationConfig>,
  actorId: string
): Promise<AegisNotificationConfig> {
  const current = await getAegisNotificationConfig();
  const webhookUrl = patch.webhookUrl !== undefined ? patch.webhookUrl.trim() : current.webhookUrl;
  if (webhookUrl && !isSafePublicHttpsUrl(webhookUrl)) {
    throw new Error("Webhook URL must be a valid public HTTPS URL.");
  }

  const next: AegisNotificationConfig = {
    cooldownMinutes: patch.cooldownMinutes ?? current.cooldownMinutes,
    stormThresholdCount: patch.stormThresholdCount ?? current.stormThresholdCount,
    stormWindowMinutes: patch.stormWindowMinutes ?? current.stormWindowMinutes,
    extraEmails:
      patch.extraEmails !== undefined
        ? patch.extraEmails.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")).slice(0, 10)
        : current.extraEmails,
    webhookUrl,
    enabledTemplates: {
      aegis_critical_alert: true,
      aegis_auto_resolved:
        patch.enabledTemplates?.aegis_auto_resolved ?? current.enabledTemplates.aegis_auto_resolved,
      aegis_manual_action: true,
      aegis_storm_digest:
        patch.enabledTemplates?.aegis_storm_digest ?? current.enabledTemplates.aegis_storm_digest,
    },
  };

  const db = await getDb();
  await db
    .insert(aegisSettings)
    .values({
      key: "aegis_notifications",
      value: next,
      updatedBy: actorId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: aegisSettings.key,
      set: { value: next, updatedBy: actorId, updatedAt: new Date() },
    });

  return next;
}

export interface AlertRecipient {
  userId: string | null;
  email: string;
  name: string;
  source: "admin" | "extra" | "fallback";
}

/**
 * Resolves all ACTIVE admin recipients live from Postgres (never cached).
 * Recruiters, reviewers, hiring managers, deactivated admins, and system_bot NEVER receive alerts.
 */
export async function resolveAlertRecipients(templateName: AegisEmailTemplateName): Promise<{
  recipients: AlertRecipient[];
  usedFallback: boolean;
  zeroActiveAdmins: boolean;
}> {
  const db = await getDb();
  const [adminRows, cfg] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        t2: users.aegisNotifyT2AutoResolved,
        t4: users.aegisNotifyT4Digest,
      })
      .from(users)
      .where(and(eq(users.role, "admin"), eq(users.isActive, true))),
    getAegisNotificationConfig(),
  ]);

  const seen = new Set<string>();
  const recipients: AlertRecipient[] = [];

  for (const a of adminRows) {
    // T1 & T3 cannot be disabled per user; T2 & T4 honour user opt-out
    if (templateName === "aegis_auto_resolved" && !a.t2) continue;
    if (templateName === "aegis_storm_digest" && !a.t4) continue;
    const email = a.email.trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    recipients.push({ userId: a.id, email, name: a.name, source: "admin" });
  }

  for (const extra of cfg.extraEmails) {
    if (!seen.has(extra)) {
      seen.add(extra);
      recipients.push({ userId: null, email: extra, name: "Security Mailbox", source: "extra" });
    }
  }

  const zeroActiveAdmins = adminRows.length === 0;
  let usedFallback = false;

  if (zeroActiveAdmins) {
    const fallback = getSecurityAlertFallbackEmail();
    if (fallback && !seen.has(fallback)) {
      seen.add(fallback);
      recipients.push({ userId: null, email: fallback, name: "Security Fallback", source: "fallback" });
      usedFallback = true;
    }
  }

  return { recipients, usedFallback, zeroActiveAdmins };
}

/**
 * Computes incident outcome strictly from recorded control evidence (never guesses "no data accessed").
 */
export function determineIncidentOutcome(input: {
  type: SecurityEventType;
  matchedRule: string | null;
  status: string;
}): SecurityIncidentOutcome {
  if (input.type === "data_exfiltration_suspected") {
    return "attempt_may_have_succeeded";
  }
  if (input.type === "notification_failure") {
    return "unknown";
  }
  // Events emitted by Edge middleware, strict Zod/input-guard, upload rejection, CSRF, or RBAC 403
  // are known to have been rejected before data access.
  const blockedTypes = new Set<SecurityEventType>([
    "sql_injection",
    "xss_payload",
    "path_traversal",
    "command_injection",
    "ssrf_probe",
    "malicious_upload",
    "malware_detected",
    "suspicious_pdf",
    "csrf_failure",
    "honeypot_triggered",
    "scanner_detected",
    "rate_limit_exceeded",
    "ddos_flood",
    "bot_activity",
    "failed_login",
    "brute_force",
    "invalid_token",
    "idor_attempt",
    "privilege_escalation_attempt",
    "auth_bypass_attempt",
  ]);
  if (blockedTypes.has(input.type)) {
    return "attempt_blocked";
  }
  return "unknown";
}

function buildPlainIncidentSummary(input: {
  type: string;
  sourceIp: string;
  targetMethod: string | null;
  targetPath: string | null;
  eventCount: number;
  outcome: SecurityIncidentOutcome;
  firstSeen: Date;
  lastSeen: Date;
}): string {
  const pb = getThreatPlaybook(input.type);
  const method = (input.targetMethod || "HTTP").toUpperCase();
  const path = sanitizeEmailAttackerField(input.targetPath || "/", 120);
  const spanMin = Math.max(1, Math.round((input.lastSeen.getTime() - input.firstSeen.getTime()) / 60_000));
  const plural = input.eventCount === 1 ? "request" : "requests";
  const outcomeClause =
    input.outcome === "attempt_blocked"
      ? "AEGIS rejected the request at the security validation layer."
      : input.outcome === "attempt_may_have_succeeded"
      ? "Abnormal activity occurred after authentication — verify whether any records were accessed."
      : "Verify the target endpoint logs to confirm whether any request succeeded.";

  return `${pb.label}: source ${input.sourceIp} triggered ${input.eventCount} ${plural} against ${method} ${path} over ${spanMin} min. ${outcomeClause}`;
}

/**
 * Correlates a persisted security_event into an open security_incident (or creates a new one).
 * Returns whether the incident was newly created or escalated to critical.
 */
export async function correlateSecurityEventToIncident(input: {
  eventId: string;
  type: SecurityEventType;
  severity: SecuritySeverity;
  ip: string;
  userId?: string | null;
  sessionId?: string | null;
  method?: string | null;
  path?: string | null;
  matchedRule?: string | null;
  payloadExcerpt?: string | null;
  sourceCountry?: string | null;
  status?: string;
}): Promise<{
  incident: typeof securityIncidents.$inferSelect;
  isNew: boolean;
  escalatedToCritical: boolean;
  outcomeEscalated: boolean;
}> {
  const now = new Date();
  const windowStart = new Date(now.getTime() - INCIDENT_CORRELATION_WINDOW_MS);
  const targetPath = input.path ? sanitizeEmailAttackerField(input.path, 200) : null;
  const outcome = determineIncidentOutcome({
    type: input.type,
    matchedRule: input.matchedRule ?? null,
    status: input.status ?? "active",
  });

  // Resolve masked account email if userId present
  let accountMasked: string | null = null;
  if (input.userId) {
    const db = await getDb();
    const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, input.userId)).limit(1);
    accountMasked = u ? maskAccountIdentifier(u.email) : maskAccountIdentifier(input.userId);
  }

  return withTransaction(async (tx) => {
    // Advisory lock serializes reference number generation and correlation lookup under Neon concurrency
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${INCIDENT_SEQ_LOCK_KEY})`);

    // Look for an active incident with same source IP + type within correlation window
    const existingRows = await tx
      .select()
      .from(securityIncidents)
      .where(
        and(
          eq(securityIncidents.sourceIp, input.ip),
          eq(securityIncidents.type, input.type),
          gte(securityIncidents.lastSeen, windowStart),
          inArray(securityIncidents.status, ["open", "contained", "needs_manual"])
        )
      )
      .orderBy(desc(securityIncidents.lastSeen))
      .limit(1);

    const existing = existingRows[0];
    const sevOrder: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 };

    if (existing) {
      const nextSev =
        (sevOrder[input.severity] ?? 1) > (sevOrder[existing.severity] ?? 1)
          ? input.severity
          : (existing.severity as SecuritySeverity);
      const escalatedToCritical = existing.severity !== "critical" && nextSev === "critical";
      const nextOutcome: SecurityIncidentOutcome =
        outcome === "attempt_may_have_succeeded" || existing.outcome === "attempt_may_have_succeeded"
          ? "attempt_may_have_succeeded"
          : existing.outcome === "unknown"
          ? outcome
          : (existing.outcome as SecurityIncidentOutcome);
      const outcomeEscalated =
        existing.outcome !== "attempt_may_have_succeeded" && nextOutcome === "attempt_may_have_succeeded";

      const assets = new Set<string>(existing.affectedAssets || []);
      if (targetPath) assets.add(`${(input.method || "HTTP").toUpperCase()} ${targetPath}`);
      if (accountMasked) assets.add(`account:${accountMasked}`);

      const [updated] = await tx
        .update(securityIncidents)
        .set({
          severity: nextSev,
          outcome: nextOutcome,
          eventCount: existing.eventCount + 1,
          lastSeen: now,
          affectedAssets: Array.from(assets).slice(0, 20),
          targetAccountMasked: existing.targetAccountMasked || accountMasked,
          updatedAt: now,
        })
        .where(eq(securityIncidents.id, existing.id))
        .returning();

      return { incident: updated, isNew: false, escalatedToCritical, outcomeEscalated };
    }

    // Generate public reference INC-YYYY-MM-NNNN
    const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const prefix = `INC-${ym}-`;
    const countRows = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(securityIncidents)
      .where(like(securityIncidents.reference, `${prefix}%`));
    const seq = (countRows[0]?.count ?? 0) + 1;
    const reference = `${prefix}${String(seq).padStart(4, "0")}`;

    const assets: string[] = [];
    if (targetPath) assets.push(`${(input.method || "HTTP").toUpperCase()} ${targetPath}`);
    if (accountMasked) assets.push(`account:${accountMasked}`);

    const id = newId("inc");
    const [created] = await tx
      .insert(securityIncidents)
      .values({
        id,
        reference,
        primaryEventId: input.eventId,
        type: input.type,
        severity: input.severity,
        status: "open",
        outcome,
        autoRemediationStatus: "none",
        sourceIp: input.ip,
        sourceCountry: input.sourceCountry ?? null,
        targetMethod: input.method ?? null,
        targetPath,
        targetAccountMasked: accountMasked,
        matchedRule: input.matchedRule ?? null,
        payloadExcerpt: input.payloadExcerpt ? sanitizeEmailAttackerField(input.payloadExcerpt, 240) : null,
        affectedAssets: assets,
        eventCount: 1,
        firstSeen: now,
        lastSeen: now,
      })
      .returning();

    return {
      incident: created,
      isNew: true,
      escalatedToCritical: false,
      outcomeEscalated: false,
    };
  });
}

async function loadRecordedActionsForIncident(incidentId: string): Promise<RecordedActionSummary[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(securityRemediationActions)
    .where(eq(securityRemediationActions.incidentId, incidentId))
    .orderBy(securityRemediationActions.executedAt);

  return rows.map((r) => ({
    executedAt: r.executedAt,
    actionLabel:
      ALLOWED_RESPONDER_ACTIONS[r.actionType as ResponderActionType]?.label || r.actionType,
    actionType: r.actionType,
    target: r.target,
    status: r.status as RecordedActionSummary["status"],
    resultDetail: r.resultDetail,
    verified: r.verified,
    verificationNote: r.verificationNote,
    errorMessage: r.errorMessage,
    rollbackInstructions: r.rollbackInstructions,
  }));
}

/**
 * Checks if critical incident volume exceeds the configured storm threshold (e.g. 5 in 10 min).
 * If so, sends one grouped T4 Storm Digest and suppresses individual T1 emails during the storm.
 */
async function checkAndSendStormDigestIfTriggered(
  cfg: AegisNotificationConfig
): Promise<boolean> {
  if (!cfg.enabledTemplates.aegis_storm_digest) return false;
  const db = await getDb();
  const now = new Date();
  const windowStart = new Date(now.getTime() - cfg.stormWindowMinutes * 60_000);

  const recentCritical = await db
    .select()
    .from(securityIncidents)
    .where(
      and(
        eq(securityIncidents.severity, "critical"),
        gte(securityIncidents.createdAt, windowStart)
      )
    )
    .orderBy(desc(securityIncidents.createdAt))
    .limit(50);

  if (recentCritical.length < cfg.stormThresholdCount) {
    return false;
  }

  // Check if a storm digest was already sent in this window
  const alreadyDigested = recentCritical.some((inc) => inc.t4DigestNotifiedAt && inc.t4DigestNotifiedAt >= windowStart);
  if (alreadyDigested) {
    return true; // Still inside active storm window; suppress individual T1
  }

  // Detect possible coordinated / distributed attack (different IPs targeting same path)
  const pathIps = new Map<string, Set<string>>();
  for (const inc of recentCritical) {
    const key = inc.targetPath || "/";
    const set = pathIps.get(key) || new Set<string>();
    set.add(inc.sourceIp);
    pathIps.set(key, set);
  }
  const coordinated = Array.from(pathIps.values()).some((set) => set.size >= 2);

  const actionSummaries = await Promise.all(
    recentCritical.map(async (inc) => {
      const acts = await loadRecordedActionsForIncident(inc.id);
      const executed = acts.filter((a) => a.status === "executed");
      const summary =
        executed.length > 0
          ? executed.map((a) => a.actionLabel).join(", ")
          : inc.autoRemediationStatus === "failed" || inc.autoRemediationStatus === "partial"
          ? "Manual action needed"
          : "Pending / monitoring";
      return {
        reference: inc.reference,
        type: inc.type,
        sourceIp: inc.sourceIp,
        targetPath: inc.targetPath,
        status: inc.status,
        actionSummary: summary,
      };
    })
  );

  const rendered = renderAegisStormDigestEmail(
    {
      windowMinutes: cfg.stormWindowMinutes,
      incidents: actionSummaries,
      coordinatedAttackDetected: coordinated,
    },
    getAppOrigin()
  );

  const { recipients, zeroActiveAdmins } = await resolveAlertRecipients("aegis_storm_digest");
  if (zeroActiveAdmins) {
    await emitZeroAdminsEvent();
  }

  const bucketKey = `${now.toISOString().slice(0, 15)}`; // 10-min idempotency bucket
  await enqueueSecurityEmailsToRecipients({
    incidentId: recentCritical[0].id,
    templateName: "aegis_storm_digest",
    stateKey: `storm_${bucketKey}`,
    rendered,
    recipients,
  });

  await db
    .update(securityIncidents)
    .set({ t4DigestNotifiedAt: now, lastNotifiedAt: now, updatedAt: now })
    .where(inArray(securityIncidents.id, recentCritical.map((r) => r.id)));

  return true;
}

async function emitZeroAdminsEvent() {
  const { emitSecurityEvent } = await import("./security-events-service");
  emitSecurityEvent({
    type: "notification_failure",
    severity: "high",
    ip: "127.0.0.1",
    method: "POST",
    path: "/internal/aegis-notifications",
    matchedRule: "zero_active_admin_recipients",
    payloadExcerpt: "No active admin recipients found for AEGIS security alerts; fallback used if configured.",
  });
}

async function enqueueSecurityEmailsToRecipients(input: {
  incidentId: string;
  templateName: AegisEmailTemplateName;
  stateKey: string;
  rendered: { subject: string; textBody: string; htmlBody: string; templateVersion: string };
  recipients: AlertRecipient[];
}): Promise<number> {
  if (input.recipients.length === 0) return 0;

  let queued = 0;
  await withTransaction(async (tx) => {
    for (const r of input.recipients) {
      const deliveryKey = `aegis:${input.incidentId}:${input.templateName}:${input.stateKey}:${r.email}`;
      const existing = await tx
        .select({ id: emailMessages.id })
        .from(emailMessages)
        .where(eq(emailMessages.deliveryKey, deliveryKey))
        .limit(1);
      if (existing.length > 0) continue;

      const mailId = newId("mail");
      await tx.insert(emailMessages).values({
        id: mailId,
        deliveryKey,
        applicationId: null,
        incidentId: input.incidentId,
        recipientUserId: r.userId,
        recipientEmail: r.email,
        recipientName: r.name,
        templateName: input.templateName,
        templateVersion: input.rendered.templateVersion,
        subject: input.rendered.subject,
        htmlBody: input.rendered.htmlBody,
        textBody: input.rendered.textBody,
        variables: { incidentId: input.incidentId, stateKey: input.stateKey },
        headersJson: {
          "Auto-Submitted": "auto-generated",
          ...(input.templateName !== "aegis_auto_resolved" ? { "X-Priority": "1", Importance: "high" } : {}),
        },
        status: "queued",
      });

      await tx.insert(outbox).values({
        id: newId("obx"),
        operationKey: `email:${mailId}`,
        topic: "send_email",
        payload: { emailMessageId: mailId },
        maxAttempts: 5,
      });
      queued++;
    }
  });

  if (queued > 0) {
    scheduleLocalWorkerDrain();
  }
  return queued;
}

/**
 * Triggers T1 (Critical Alert), T2 (Auto-Resolved), or T3 (Manual Action Needed) idempotently.
 */
export async function triggerIncidentNotification(input: {
  incidentId: string;
  template: "aegis_critical_alert" | "aegis_auto_resolved" | "aegis_manual_action";
  stateKey: string;
  autonomyMode: string;
  whySummary?: string;
  verificationSummary?: string;
  stillExposedSummary?: string;
  forceBypassStorm?: boolean;
}): Promise<{ queuedCount: number; stormDigested?: boolean }> {
  const db = await getDb();
  const [inc] = await db
    .select()
    .from(securityIncidents)
    .where(eq(securityIncidents.id, input.incidentId))
    .limit(1);
  if (!inc) return { queuedCount: 0 };

  const cfg = await getAegisNotificationConfig();
  if (input.template === "aegis_auto_resolved" && !cfg.enabledTemplates.aegis_auto_resolved) {
    return { queuedCount: 0 };
  }

  // Storm check for T1 critical alerts (never blocks T3 manual action)
  if (input.template === "aegis_critical_alert" && !input.forceBypassStorm) {
    const stormed = await checkAndSendStormDigestIfTriggered(cfg);
    if (stormed) {
      return { queuedCount: 0, stormDigested: true };
    }
  }

  const actions = await loadRecordedActionsForIncident(inc.id);
  const plainSummary =
    inc.aiSummary ||
    buildPlainIncidentSummary({
      type: inc.type,
      sourceIp: inc.sourceIp,
      targetMethod: inc.targetMethod,
      targetPath: inc.targetPath,
      eventCount: inc.eventCount,
      outcome: inc.outcome as SecurityIncidentOutcome,
      firstSeen: inc.firstSeen,
      lastSeen: inc.lastSeen,
    });

  const emailData = {
    incidentId: inc.id,
    incidentRef: inc.reference,
    type: inc.type,
    severity: inc.severity,
    outcome: inc.outcome as SecurityIncidentOutcome,
    detectedAt: inc.firstSeen,
    lastSeenAt: inc.lastSeen,
    eventCount: inc.eventCount,
    sourceIp: inc.sourceIp,
    sourceCountry: inc.sourceCountry,
    targetMethod: inc.targetMethod,
    targetPath: inc.targetPath,
    targetAccountMasked: inc.targetAccountMasked,
    matchedRule: inc.matchedRule,
    payloadExcerpt: inc.payloadExcerpt,
    plainSummary,
    autonomyMode: input.autonomyMode,
    whySummary: input.whySummary,
    verificationSummary: input.verificationSummary || inc.verificationSummary || undefined,
    stillExposedSummary: input.stillExposedSummary,
    actions,
  };

  const rendered =
    input.template === "aegis_critical_alert"
      ? renderAegisCriticalAlertEmail(emailData, getAppOrigin())
      : input.template === "aegis_auto_resolved"
      ? renderAegisAutoResolvedEmail(emailData, getAppOrigin())
      : renderAegisManualActionEmail(emailData, getAppOrigin());

  const { recipients, zeroActiveAdmins } = await resolveAlertRecipients(input.template);
  if (zeroActiveAdmins) {
    await emitZeroAdminsEvent();
  }

  const queuedCount = await enqueueSecurityEmailsToRecipients({
    incidentId: inc.id,
    templateName: input.template,
    stateKey: input.stateKey,
    rendered,
    recipients,
  });

  const now = new Date();
  const patch: Partial<typeof securityIncidents.$inferInsert> = {
    lastNotifiedAt: now,
    updatedAt: now,
  };
  if (input.template === "aegis_critical_alert") patch.t1NotifiedAt = now;
  if (input.template === "aegis_auto_resolved") patch.t2NotifiedAt = now;
  if (input.template === "aegis_manual_action") patch.t3NotifiedAt = now;

  await db.update(securityIncidents).set(patch).where(eq(securityIncidents.id, inc.id));
  return { queuedCount };
}

export async function listSecurityIncidents(limit = 50) {
  const db = await getDb();
  const rows = await db
    .select()
    .from(securityIncidents)
    .orderBy(desc(securityIncidents.lastSeen))
    .limit(Math.min(100, Math.max(1, limit)));

  const ids = rows.map((r) => r.id);
  const actionsByIncident = new Map<string, number>();
  if (ids.length > 0) {
    const acts = await db
      .select({ incidentId: securityRemediationActions.incidentId })
      .from(securityRemediationActions)
      .where(inArray(securityRemediationActions.incidentId, ids));
    for (const a of acts) {
      actionsByIncident.set(a.incidentId, (actionsByIncident.get(a.incidentId) || 0) + 1);
    }
  }

  return rows.map((r) => ({
    ...r,
    actionCount: actionsByIncident.get(r.id) || 0,
    playbookLabel: getThreatPlaybook(r.type).label,
  }));
}

export async function getSecurityIncidentDetail(incidentId: string) {
  const db = await getDb();
  const [incident] = await db
    .select()
    .from(securityIncidents)
    .where(eq(securityIncidents.id, incidentId))
    .limit(1);
  if (!incident) return null;

  const [actions, notifications, relatedEvents] = await Promise.all([
    db
      .select()
      .from(securityRemediationActions)
      .where(eq(securityRemediationActions.incidentId, incident.id))
      .orderBy(securityRemediationActions.executedAt),
    db
      .select({
        id: emailMessages.id,
        templateName: emailMessages.templateName,
        recipientUserId: emailMessages.recipientUserId,
        recipientEmail: emailMessages.recipientEmail,
        status: emailMessages.status,
        providerMessageId: emailMessages.providerMessageId,
        errorMessage: emailMessages.errorMessage,
        sentAt: emailMessages.sentAt,
        createdAt: emailMessages.createdAt,
      })
      .from(emailMessages)
      .where(eq(emailMessages.incidentId, incident.id))
      .orderBy(desc(emailMessages.createdAt)),
    db
      .select()
      .from(securityEvents)
      .where(
        and(
          eq(securityEvents.ip, incident.sourceIp),
          eq(securityEvents.type, incident.type)
        )
      )
      .orderBy(desc(securityEvents.lastSeen))
      .limit(20),
  ]);

  const playbook = buildPlaybookGuidance({
    type: incident.type,
    targetPath: incident.targetPath,
    outcome: incident.outcome as SecurityIncidentOutcome,
  });

  return {
    incident,
    playbook,
    actions: actions.map((a) => ({
      ...a,
      actionLabel: ALLOWED_RESPONDER_ACTIONS[a.actionType as ResponderActionType]?.label || a.actionType,
    })),
    notifications: notifications.map((n) => ({
      id: n.id,
      templateName: n.templateName,
      recipientUserId: n.recipientUserId,
      toEmailMasked: maskAccountIdentifier(n.recipientEmail),
      status: n.status,
      providerMessageId: n.providerMessageId,
      errorMessage: n.errorMessage,
      sentAt: n.sentAt,
      createdAt: n.createdAt,
    })),
    relatedEvents,
  };
}

export async function listSecurityNotificationsLog(limit = 50) {
  const db = await getDb();
  const rows = await db
    .select({
      id: emailMessages.id,
      incidentId: emailMessages.incidentId,
      templateName: emailMessages.templateName,
      recipientUserId: emailMessages.recipientUserId,
      recipientEmail: emailMessages.recipientEmail,
      subject: emailMessages.subject,
      status: emailMessages.status,
      providerMessageId: emailMessages.providerMessageId,
      errorMessage: emailMessages.errorMessage,
      sentAt: emailMessages.sentAt,
      createdAt: emailMessages.createdAt,
    })
    .from(emailMessages)
    .where(and(like(emailMessages.templateName, "aegis_%"), isNotNull(emailMessages.id)))
    .orderBy(desc(emailMessages.createdAt))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    incidentId: r.incidentId,
    templateName: r.templateName,
    recipientUserId: r.recipientUserId,
    toEmailMasked: maskAccountIdentifier(r.recipientEmail),
    subject: r.subject,
    status: r.status,
    providerMessageId: r.providerMessageId,
    errorMessage: r.errorMessage,
    sentAt: r.sentAt,
    createdAt: r.createdAt,
  }));
}

export async function updateIncidentStatusManual(input: {
  incidentId: string;
  status: SecurityIncidentStatus;
  actorId: string;
  actorRole: string;
}) {
  const db = await getDb();
  const now = new Date();
  const [updated] = await db
    .update(securityIncidents)
    .set({
      status: input.status,
      handledBy: input.actorId,
      handledAt: now,
      updatedAt: now,
    })
    .where(eq(securityIncidents.id, input.incidentId))
    .returning();
  return updated || null;
}
