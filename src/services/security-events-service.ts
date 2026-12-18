import { EventEmitter } from "events";
import net from "net";
import { and, asc, desc, eq, gte, isNull, or } from "drizzle-orm";
import { getDb, withTransaction } from "@/db/client";
import {
  aegisSettings,
  auditLog,
  blockedIps,
  emailMessages,
  ipAllowlist,
  outbox,
  securityEvents,
  users,
  type SecurityEventStatus,
  type SecurityEventType,
  type SecuritySeverity,
} from "@/db/schema";
import { newId, sha256 } from "@/lib/crypto";
import { renderEmailTemplate } from "@/lib/email-templates";
import { sanitizeExcerpt } from "@/lib/security/inspector";
import { logSecurityError, logSecurityWarn } from "@/lib/security/logger";
import { isSafePublicHttpsUrl } from "@/lib/security/url-safety";

const GENESIS_HASH = "0".repeat(64);
const DEDUPE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const ALERT_THROTTLE_MS = 10 * 60 * 1000; // 10 minutes per (type, ip)

export interface EmitSecurityEventInput {
  type: SecurityEventType;
  severity?: SecuritySeverity;
  ip: string;
  userId?: string | null;
  sessionId?: string | null;
  userAgent?: string | null;
  method?: string | null;
  path?: string | null;
  matchedRule?: string | null;
  payloadExcerpt?: string | null;
  geo?: { country?: string; city?: string; asn?: string } | null;
  status?: SecurityEventStatus;
  notes?: string | null;
  immediateBlock?: boolean;
}

const DEFAULT_SEVERITY_BY_TYPE: Record<SecurityEventType, SecuritySeverity> = {
  failed_login: "low",
  brute_force: "high",
  sql_injection: "high",
  xss_payload: "high",
  path_traversal: "high",
  command_injection: "critical",
  ssrf_probe: "critical",
  ddos_flood: "critical",
  rate_limit_exceeded: "medium",
  malicious_upload: "high",
  malware_detected: "critical",
  suspicious_pdf: "high",
  csrf_failure: "medium",
  auth_bypass_attempt: "high",
  privilege_escalation_attempt: "critical",
  idor_attempt: "high",
  data_exfiltration_suspected: "high",
  bot_activity: "medium",
  honeypot_triggered: "high",
  invalid_token: "low",
  scanner_detected: "high",
  notification_failure: "high",
  other: "low",
};

// Global state persisted across hot reloads
const globalAegis = globalThis as unknown as {
  __aegisBus?: EventEmitter;
  __aegisQueue?: EmitSecurityEventInput[];
  __aegisDrainPromise?: Promise<void> | null;
  __aegisBlockedCache?: Map<string, number | null>; // ip -> expiresAt ms (null = permanent)
  __aegisAllowlistCache?: Set<string>;
  __aegisCacheLoadedAt?: number;
  __aegisAlertThrottle?: Map<string, number>;
};

function getBus(): EventEmitter {
  if (!globalAegis.__aegisBus) {
    const bus = new EventEmitter();
    bus.setMaxListeners(100);
    globalAegis.__aegisBus = bus;
  }
  return globalAegis.__aegisBus;
}

function getQueue(): EmitSecurityEventInput[] {
  if (!globalAegis.__aegisQueue) globalAegis.__aegisQueue = [];
  return globalAegis.__aegisQueue;
}

function getBlockedCache(): Map<string, number | null> {
  if (!globalAegis.__aegisBlockedCache) globalAegis.__aegisBlockedCache = new Map();
  return globalAegis.__aegisBlockedCache;
}

function getAllowlistCache(): Set<string> {
  if (!globalAegis.__aegisAllowlistCache) {
    globalAegis.__aegisAllowlistCache = new Set(["127.0.0.1", "::1"]);
  }
  return globalAegis.__aegisAllowlistCache;
}

export function subscribeSecurityEvents(
  listener: (payload: { kind: "event" | "block" | "scan"; data: Record<string, unknown> }) => void
): () => void {
  const bus = getBus();
  bus.on("aegis", listener);
  return () => {
    bus.off("aegis", listener);
  };
}

/**
 * Computes the deterministic SHA-256 chain hash over an immutable event record.
 */
export function computeSecurityEventHash(fields: {
  id: string;
  prevHash: string;
  type: string;
  severity: string;
  ip: string;
  method: string | null;
  path: string | null;
  matchedRule: string | null;
  payloadExcerpt: string | null;
  firstSeenIso: string;
}): string {
  const canonical = [
    fields.id,
    fields.prevHash,
    fields.type,
    fields.severity,
    fields.ip,
    fields.method ?? "",
    fields.path ?? "",
    fields.matchedRule ?? "",
    fields.payloadExcerpt ?? "",
    fields.firstSeenIso,
  ].join("|");
  return sha256(canonical);
}

/**
 * Checks whether an IP matches an exact IP or IPv4 CIDR rule (e.g. 10.0.0.0/24).
 */
export function ipMatchesRule(ip: string, rule: string): boolean {
  const cleanIp = ip.trim().toLowerCase();
  const cleanRule = rule.trim().toLowerCase();
  if (!cleanIp || !cleanRule) return false;
  if (cleanIp === cleanRule) return true;
  if (!cleanRule.includes("/")) return false;

  const [netAddr, prefixStr] = cleanRule.split("/");
  const prefix = Number(prefixStr);
  if (!net.isIPv4(cleanIp) || !net.isIPv4(netAddr) || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }
  const toInt = (addr: string) =>
    addr.split(".").reduce((acc, oct) => ((acc << 8) | Number(oct)) >>> 0, 0);
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (toInt(cleanIp) & mask) === (toInt(netAddr) & mask);
}

export async function refreshIpPolicyCaches(force = false): Promise<void> {
  const now = Date.now();
  if (!force && globalAegis.__aegisCacheLoadedAt && now - globalAegis.__aegisCacheLoadedAt < 15_000) {
    return;
  }
  try {
    const db = await getDb();
    const [allowRows, blockRows] = await Promise.all([
      db.select({ ipOrCidr: ipAllowlist.ipOrCidr }).from(ipAllowlist),
      db.select().from(blockedIps).where(eq(blockedIps.status, "active")),
    ]);

    const allow = new Set<string>();
    for (const r of allowRows) allow.add(r.ipOrCidr);
    globalAegis.__aegisAllowlistCache = allow;

    const blocked = new Map<string, number | null>();
    for (const b of blockRows) {
      if (b.expiresAt && b.expiresAt.getTime() <= now) {
        await db.update(blockedIps).set({ status: "expired" }).where(eq(blockedIps.id, b.id));
        continue;
      }
      blocked.set(b.ipOrCidr, b.expiresAt ? b.expiresAt.getTime() : null);
    }
    globalAegis.__aegisBlockedCache = blocked;
    globalAegis.__aegisCacheLoadedAt = now;
  } catch (err) {
    logSecurityError("aegis_cache_refresh_failed", err);
  }
}

export function resetSecurityEventCaches(): void {
  globalAegis.__aegisBlockedCache = new Map();
  globalAegis.__aegisAllowlistCache = new Set(["127.0.0.1", "::1"]);
  globalAegis.__aegisCacheLoadedAt = 0;
  globalAegis.__aegisAlertThrottle = new Map();
  globalAegis.__aegisQueue = [];
  globalAegis.__aegisDrainPromise = null;
}

export async function isIpAllowlisted(ip: string): Promise<boolean> {
  await refreshIpPolicyCaches();
  for (const rule of getAllowlistCache()) {
    if (ipMatchesRule(ip, rule)) return true;
  }
  return false;
}

export async function isIpBlocked(ip: string): Promise<{ blocked: boolean; reason?: string; expiresAt?: string | null }> {
  if (!ip) return { blocked: false };
  if (await isIpAllowlisted(ip)) return { blocked: false };

  const now = Date.now();
  for (const [rule, exp] of getBlockedCache().entries()) {
    if (exp !== null && exp <= now) continue;
    if (ipMatchesRule(ip, rule)) {
      return {
        blocked: true,
        reason: "IP blocked by AEGIS security policy",
        expiresAt: exp ? new Date(exp).toISOString() : null,
      };
    }
  }
  return { blocked: false };
}

/**
 * Synchronous fast-path check using warm in-memory cache (for middleware/hot path).
 */
export function isIpBlockedFast(ip: string): boolean {
  if (!ip) return false;
  for (const allowRule of getAllowlistCache()) {
    if (ipMatchesRule(ip, allowRule)) return false;
  }
  const now = Date.now();
  for (const [rule, exp] of getBlockedCache().entries()) {
    if (exp !== null && exp <= now) continue;
    if (ipMatchesRule(ip, rule)) return true;
  }
  return false;
}

async function getAegisSettingValue<T>(key: string, fallback: T): Promise<T> {
  try {
    const db = await getDb();
    const rows = await db.select().from(aegisSettings).where(eq(aegisSettings.key, key)).limit(1);
    return rows[0] ? (rows[0].value as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Auto-blocks an offending IP with escalating temporary durations (respecting ip_allowlist).
 */
export async function maybeAutoBlockIp(input: {
  ip: string;
  reason: string;
  sourceEventId: string;
  forceImmediate?: boolean;
}): Promise<{ blocked: boolean; blockId?: string; skippedAllowlist?: boolean }> {
  const ip = input.ip.trim();
  if (!ip || ip === "unknown") return { blocked: false };

  // Never block allowlisted IPs (office IPs, localhost, health checks)
  if (await isIpAllowlisted(ip)) {
    return { blocked: false, skippedAllowlist: true };
  }

  const autoEnabled = await getAegisSettingValue<boolean>("auto_block_enabled", true);
  if (!autoEnabled && !input.forceImmediate) return { blocked: false };

  const threshold = Number(await getAegisSettingValue<number>("auto_block_threshold_5m", 5));
  const baseMinutes = Number(await getAegisSettingValue<number>("auto_block_base_minutes", 30));

  const db = await getDb();
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);

  if (!input.forceImmediate) {
    const recent = await db
      .select({ count: securityEvents.count, severity: securityEvents.severity })
      .from(securityEvents)
      .where(and(eq(securityEvents.ip, ip), gte(securityEvents.lastSeen, fiveMinAgo)));

    const totalScore = recent.reduce((acc, r) => {
      const weight = r.severity === "critical" ? 3 : r.severity === "high" ? 2 : 1;
      return acc + r.count * weight;
    }, 0);

    if (totalScore < threshold) {
      return { blocked: false };
    }
  }

  // Already actively blocked?
  const existing = await db
    .select()
    .from(blockedIps)
    .where(and(eq(blockedIps.ipOrCidr, ip), eq(blockedIps.status, "active")))
    .limit(1);
  if (existing[0] && (!existing[0].expiresAt || existing[0].expiresAt > new Date())) {
    return { blocked: true, blockId: existing[0].id };
  }

  // Escalate duration based on prior block history for this IP (max 24h; permanent blocks are manual only)
  const history = await db
    .select({ id: blockedIps.id })
    .from(blockedIps)
    .where(eq(blockedIps.ipOrCidr, ip));
  const escalationFactor = Math.min(48, Math.pow(2, history.length));
  const durationMinutes = Math.min(24 * 60, Math.max(15, baseMinutes * escalationFactor));
  const expiresAt = new Date(Date.now() + durationMinutes * 60 * 1000);

  const blockId = newId("blk");
  await db.insert(blockedIps).values({
    id: blockId,
    ipOrCidr: ip,
    reason: input.reason.slice(0, 300),
    sourceEventId: input.sourceEventId,
    createdBy: "auto",
    expiresAt,
    status: "active",
  });

  // Update source event status to blocked
  await db
    .update(securityEvents)
    .set({ status: "blocked" })
    .where(eq(securityEvents.id, input.sourceEventId));

  getBlockedCache().set(ip, expiresAt.getTime());
  getBus().emit("aegis", {
    kind: "block",
    data: { id: blockId, ipOrCidr: ip, reason: input.reason, expiresAt: expiresAt.toISOString() },
  });

  logSecurityWarn("aegis_ip_auto_blocked", { ip, blockId, durationMinutes, reason: input.reason });
  return { blocked: true, blockId };
}

async function dispatchSecurityAlertIfNeeded(event: {
  id: string;
  type: string;
  severity: string;
  ip: string;
  path: string | null;
  matchedRule: string | null;
}): Promise<void> {
  if (event.severity !== "high" && event.severity !== "critical") return;
  if (process.env.NODE_ENV === "test") return;

  if (!globalAegis.__aegisAlertThrottle) globalAegis.__aegisAlertThrottle = new Map();
  const throttleKey = `${event.type}:${event.ip}`;
  const lastAlert = globalAegis.__aegisAlertThrottle.get(throttleKey) || 0;
  if (Date.now() - lastAlert < ALERT_THROTTLE_MS) return;
  globalAegis.__aegisAlertThrottle.set(throttleKey, Date.now());

  try {
    // Optional outbound Slack/WhatsApp/generic webhook (validated against SSRF!)
    const configuredUrl =
      (await getAegisSettingValue<string>("alert_webhook_url", "")) ||
      process.env.AEGIS_ALERT_WEBHOOK_URL ||
      "";
    if (configuredUrl && isSafePublicHttpsUrl(configuredUrl)) {
      await fetch(configuredUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: `[AEGIS ${event.severity.toUpperCase()}] ${event.type} detected from ${event.ip} on ${event.path || "/"} (rule: ${event.matchedRule || "policy"})`,
          eventId: event.id,
          severity: event.severity,
          type: event.type,
          ip: event.ip,
        }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    }

    // Queue throttled admin email alert via existing durable outbox
    const emailEnabled = await getAegisSettingValue<boolean>("alert_email_enabled", true);
    if (emailEnabled) {
      const db = await getDb();
      const admins = await db
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(and(eq(users.role, "admin"), eq(users.isActive, true)))
        .limit(5);
      for (const admin of admins) {
        const mailId = newId("mail");
        const key = `aegis_alert:${event.id}:${admin.email}`;
        await db
          .insert(emailMessages)
          .values({
            id: mailId,
            deliveryKey: key,
            recipientEmail: admin.email,
            recipientName: admin.name,
            ...renderEmailTemplate("aegis_security_alert", {
              eventId: event.id, type: event.type, severity: event.severity,
              ip: event.ip, path: event.path || "N/A", rule: event.matchedRule || "N/A",
            }),
            status: "queued",
          })
          .onConflictDoNothing();
        await db
          .insert(outbox)
          .values({
            id: newId("obx"),
            operationKey: `email:${key}`,
            topic: "send_email",
            payload: { emailMessageId: mailId },
            status: "pending",
            dueAt: new Date(),
          })
          .onConflictDoNothing();
      }
    }
  } catch (err) {
    logSecurityError("aegis_alert_dispatch_failed", err);
  }
}

/**
 * Persists a single security event with rolling-window deduplication, SHA-256 hash chaining,
 * and auto-block evaluation. Never throws to callers.
 */
export async function persistSecurityEvent(input: EmitSecurityEventInput): Promise<{ id: string } | null> {
  try {
    const ip = sanitizeExcerpt(input.ip || "unknown", 64);
    const type = input.type;
    const severity: SecuritySeverity = input.severity ?? DEFAULT_SEVERITY_BY_TYPE[type] ?? "medium";
    const path = input.path ? sanitizeExcerpt(input.path, 256) : null;
    const method = input.method ? sanitizeExcerpt(input.method.toUpperCase(), 12) : null;
    const matchedRule = input.matchedRule ? sanitizeExcerpt(input.matchedRule, 120) : null;
    const payloadExcerpt = input.payloadExcerpt ? sanitizeExcerpt(input.payloadExcerpt, 512) : null;
    const userAgent = input.userAgent ? sanitizeExcerpt(input.userAgent, 256) : null;
    const now = new Date();
    const dedupeCutoff = new Date(now.getTime() - DEDUPE_WINDOW_MS);

    const saved = await withTransaction(async (tx) => {
      // Rolling-window deduplication: same (ip, type, path) while active within 5m
      const existingRows = await tx
        .select()
        .from(securityEvents)
        .where(
          and(
            eq(securityEvents.ip, ip),
            eq(securityEvents.type, type),
            path === null ? isNull(securityEvents.path) : eq(securityEvents.path, path),
            or(eq(securityEvents.status, "active"), eq(securityEvents.status, "blocked")),
            gte(securityEvents.lastSeen, dedupeCutoff)
          )
        )
        .orderBy(desc(securityEvents.lastSeen))
        .limit(1);

      if (existingRows[0]) {
        const cur = existingRows[0];
        const nextCount = cur.count + 1;
        await tx
          .update(securityEvents)
          .set({
            count: nextCount,
            lastSeen: now,
          })
          .where(eq(securityEvents.id, cur.id));
        return { id: cur.id, aggregated: true, severity: cur.severity as SecuritySeverity, count: nextCount };
      }

      // Hash-chain against the latest row
      const latestRows = await tx
        .select({ hash: securityEvents.hash })
        .from(securityEvents)
        .orderBy(desc(securityEvents.firstSeen), desc(securityEvents.id))
        .limit(1);
      const prevHash = latestRows[0]?.hash || GENESIS_HASH;

      const id = newId("sec");
      const firstSeenIso = now.toISOString();
      const hash = computeSecurityEventHash({
        id,
        prevHash,
        type,
        severity,
        ip,
        method,
        path,
        matchedRule,
        payloadExcerpt,
        firstSeenIso,
      });

      await tx.insert(securityEvents).values({
        id,
        type,
        severity,
        ip,
        userId: input.userId ?? null,
        sessionId: input.sessionId ?? null,
        userAgent,
        method,
        path,
        matchedRule,
        payloadExcerpt,
        geo: input.geo ?? null,
        status: input.status ?? "active",
        count: 1,
        firstSeen: now,
        lastSeen: now,
        notes: input.notes ?? null,
        prevHash,
        hash,
      });

      return { id, aggregated: false, severity, count: 1 };
    });

    getBus().emit("aegis", {
      kind: "event",
      data: {
        id: saved.id,
        type,
        severity: saved.severity,
        ip,
        path,
        count: saved.count,
        lastSeen: now.toISOString(),
      },
    });

    // Evaluate auto-block & alerting asynchronously
    const shouldForceBlock =
      Boolean(input.immediateBlock) ||
      type === "honeypot_triggered" ||
      type === "malware_detected" ||
      type === "ddos_flood";

    if (
      shouldForceBlock ||
      severity === "high" ||
      severity === "critical" ||
      type === "failed_login" ||
      type === "rate_limit_exceeded"
    ) {
      await maybeAutoBlockIp({
        ip,
        reason: `Auto-blocked after ${type}${matchedRule ? ` (${matchedRule})` : ""}`,
        sourceEventId: saved.id,
        forceImmediate: shouldForceBlock,
      });
    }

    // Correlate high/critical threats into AEGIS Security Incidents and trigger T1/T2/T3/T4 alerts + Policy Auto-Responder
    if (saved.severity === "critical" || saved.severity === "high") {
      try {
        const [{ correlateSecurityEventToIncident }, { handleIncidentAlertAndAutoResponse }] =
          await Promise.all([
            import("./aegis-incidents-service"),
            import("./aegis-responder-service"),
          ]);
        const correlated = await correlateSecurityEventToIncident({
          eventId: saved.id,
          type,
          severity: saved.severity,
          ip,
          userId: input.userId ?? null,
          sessionId: input.sessionId ?? null,
          method,
          path,
          matchedRule,
          payloadExcerpt,
          sourceCountry: input.geo?.country ?? null,
          status: input.status ?? "active",
        });

        await handleIncidentAlertAndAutoResponse({
          incident: correlated.incident,
          isNew: correlated.isNew,
          escalatedToCritical: correlated.escalatedToCritical,
          outcomeEscalated: correlated.outcomeEscalated,
          eventId: saved.id,
          userId: input.userId ?? null,
          sessionId: input.sessionId ?? null,
        });
      } catch (incErr) {
        logSecurityError("aegis_incident_pipeline_failed", incErr, { eventId: saved.id, type });
      }
    }

    // Trigger AEGIS Autonomous AI Defense log (gpt-6-luna) asynchronously for medium/high/critical threats
    if (
      process.env.NODE_ENV !== "test" &&
      (!saved.aggregated || saved.count === 3) &&
      (saved.severity === "critical" || saved.severity === "high" || saved.severity === "medium")
    ) {
      void import("./aegis-ai-defense-service")
        .then((mod) =>
          mod.analyzeAndRespondToThreatWithAi({
            eventId: saved.id,
            ip,
            type,
            severity: saved.severity,
            method,
            path,
            matchedRule,
            payloadExcerpt,
            userAgent,
            count: saved.count,
          })
        )
        .catch(() => {});
    }

    return { id: saved.id };
  } catch (err) {
    logSecurityError("aegis_emit_event_failed", err, { type: input.type, ip: input.ip });
    return null;
  }
}

async function drainQueue(): Promise<void> {
  const queue = getQueue();
  while (queue.length > 0) {
    const next = queue.shift();
    if (!next) continue;
    await persistSecurityEvent(next);
  }
}

/**
 * Non-blocking fire-and-forget security event emitter (Phase 1.0).
 * Buffers events in an async in-process queue so logging never blocks or fails a request.
 */
export function emitSecurityEvent(input: EmitSecurityEventInput): void {
  const queue = getQueue();
  if (queue.length >= 1000) {
    // Drop oldest under extreme flood to guarantee bounded memory
    queue.shift();
  }
  queue.push(input);
  if (!globalAegis.__aegisDrainPromise) {
    globalAegis.__aegisDrainPromise = drainQueue().finally(() => {
      globalAegis.__aegisDrainPromise = null;
      if (getQueue().length > 0) {
        globalAegis.__aegisDrainPromise = drainQueue().finally(() => {
          globalAegis.__aegisDrainPromise = null;
        });
      }
    });
  }
}

/**
 * Waits for all queued security events to finish writing (useful in tests and graceful shutdown).
 */
export async function flushSecurityEvents(): Promise<void> {
  if (globalAegis.__aegisDrainPromise) {
    await globalAegis.__aegisDrainPromise;
  }
  if (getQueue().length > 0) {
    await drainQueue();
  }
}

/**
 * Verifies the cryptographic SHA-256 hash chain across all `security_events` rows.
 */
export async function verifySecurityEventChain(): Promise<{
  valid: boolean;
  checkedCount: number;
  brokenAtId: string | null;
  reason?: string;
}> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(securityEvents)
    .orderBy(asc(securityEvents.firstSeen), asc(securityEvents.id));

  let expectedPrev = GENESIS_HASH;
  for (const row of rows) {
    if (row.prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: rows.length,
        brokenAtId: row.id,
        reason: "Previous hash link mismatch (possible deletion or reordering).",
      };
    }
    const recomputed = computeSecurityEventHash({
      id: row.id,
      prevHash: row.prevHash,
      type: row.type,
      severity: row.severity,
      ip: row.ip,
      method: row.method,
      path: row.path,
      matchedRule: row.matchedRule,
      payloadExcerpt: row.payloadExcerpt,
      firstSeenIso: row.firstSeen.toISOString(),
    });
    if (recomputed !== row.hash) {
      return {
        valid: false,
        checkedCount: rows.length,
        brokenAtId: row.id,
        reason: "Row payload hash mismatch (record tampered).",
      };
    }
    expectedPrev = row.hash;
  }

  return { valid: true, checkedCount: rows.length, brokenAtId: null };
}

/**
 * Records a tamper-evident hash-chained admin action in `audit_log` with IP & UA context.
 */
export async function recordChainedAuditLog(input: {
  actorId: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<string> {
  const id = newId("aud");
  const now = new Date();
  await withTransaction(async (tx) => {
    const latest = await tx
      .select({ hash: auditLog.hash })
      .from(auditLog)
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(1);
    const prevHash = latest[0]?.hash || GENESIS_HASH;
    const hash = sha256(
      [
        id,
        prevHash,
        input.actorId ?? "",
        input.actorRole,
        input.action,
        input.entityType,
        input.entityId,
        JSON.stringify(input.metadata ?? {}),
        now.toISOString(),
      ].join("|")
    );
    await tx.insert(auditLog).values({
      id,
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata ?? {},
      ipAddress: input.ipAddress ? sanitizeExcerpt(input.ipAddress, 64) : null,
      userAgent: input.userAgent ? sanitizeExcerpt(input.userAgent, 256) : null,
      prevHash,
      hash,
      createdAt: now,
    });
  });
  return id;
}
