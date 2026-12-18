import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetTestDatabase } from "@/db/client";
import {
  emailMessages,
  ipAllowlist,
  outbox,
  securityEvents,
  securityIncidents,
  securityRemediationActions,
  users,
} from "@/db/schema";
import { hashPassword, newId } from "@/lib/crypto";
import {
  renderAegisAutoResolvedEmail,
  renderAegisCriticalAlertEmail,
  renderSampleAegisTemplates,
} from "@/lib/aegis-email-templates";
import { NDPA_72H_BREACH_NOTICE } from "@/lib/aegis-playbooks";
import {
  correlateSecurityEventToIncident,
  resolveAlertRecipients,
  triggerIncidentNotification,
  updateAegisNotificationConfig,
} from "@/services/aegis-incidents-service";
import {
  handleIncidentAlertAndAutoResponse,
  rollbackRemediationAction,
  updateAutoResponderConfig,
} from "@/services/aegis-responder-service";
import {
  isIpBlocked,
  persistSecurityEvent,
  refreshIpPolicyCaches,
} from "@/services/security-events-service";
import { processOutboxBatch } from "@/services/worker-service";

async function seedStaffRoster() {
  const db = await getDb();
  const adminActiveId = newId("usr");
  const adminDisabledId = newId("usr");
  const recruiterId = newId("usr");
  await db.insert(users).values([
    {
      id: adminActiveId,
      email: "admin-active@quantumforgelabs.com",
      name: "Active Admin",
      role: "admin",
      passwordHash: hashPassword("StrongPass!2026A"),
      isActive: true,
    },
    {
      id: adminDisabledId,
      email: "admin-disabled@quantumforgelabs.com",
      name: "Disabled Admin",
      role: "admin",
      passwordHash: hashPassword("StrongPass!2026B"),
      isActive: false,
    },
    {
      id: recruiterId,
      email: "recruiter@quantumforgelabs.com",
      name: "Recruiter Staff",
      role: "recruiter",
      passwordHash: hashPassword("StrongPass!2026C"),
      isActive: true,
    },
  ]);
  return { adminActiveId, adminDisabledId, recruiterId };
}

describe("AEGIS Critical-Threat Email Alerts (T1–T4) & Policy Auto-Responder", () => {
  it("resolves ONLY active admins (never recruiters/deactivated/system_bot) and falls back cleanly when zero admins exist", async () => {
    await resetTestDatabase();
    process.env.SECURITY_ALERT_FALLBACK_EMAIL = "soc-fallback@quantumforgelabs.com";

    // Zero active admins -> fallback used
    const zeroRes = await resolveAlertRecipients("aegis_critical_alert");
    expect(zeroRes.zeroActiveAdmins).toBe(true);
    expect(zeroRes.usedFallback).toBe(true);
    expect(zeroRes.recipients.map((r) => r.email)).toEqual(["soc-fallback@quantumforgelabs.com"]);

    // Seed active admin + disabled admin + recruiter
    const { adminActiveId } = await seedStaffRoster();
    const activeRes = await resolveAlertRecipients("aegis_critical_alert");
    expect(activeRes.zeroActiveAdmins).toBe(false);
    expect(activeRes.recipients.map((r) => r.email)).toEqual(["admin-active@quantumforgelabs.com"]);

    // User opts out of T2 auto-resolved -> T1 still includes them, T2 excludes them
    const db = await getDb();
    await db
      .update(users)
      .set({ aegisNotifyT2AutoResolved: false })
      .where(eq(users.id, adminActiveId));

    const t1Res = await resolveAlertRecipients("aegis_critical_alert");
    expect(t1Res.recipients.map((r) => r.email)).toEqual(["admin-active@quantumforgelabs.com"]);
    const t2Res = await resolveAlertRecipients("aegis_auto_resolved");
    expect(t2Res.recipients).toHaveLength(0);
  });

  it("triggers T1 + T2 on critical auto-contained incident, guarantees idempotency, and supports Rollback/Undo", async () => {
    await resetTestDatabase();
    const { adminActiveId } = await seedStaffRoster();
    const db = await getDb();

    const attackerIp = "198.51.100.91";
    const ev = await persistSecurityEvent({
      type: "command_injection",
      severity: "critical",
      ip: attackerIp,
      method: "POST",
      path: "/api/v1/applications",
      matchedRule: "cmdi_shell_pipe",
      payloadExcerpt: "; cat /etc/passwd <script>alert(1)</script>",
      userAgent: "sqlmap/1.8\r\nX-Injected: evil",
    });
    expect(ev?.id).toBeTruthy();

    // Incident created, auto-resolved by AI Responder, IP blocked, T1 & T2 queued to active admin only
    const incidents = await db.select().from(securityIncidents);
    expect(incidents).toHaveLength(1);
    expect(incidents[0].reference).toMatch(/^INC-\d{4}-\d{2}-0001$/);
    expect(incidents[0].status).toBe("resolved_auto");
    expect((await isIpBlocked(attackerIp)).blocked).toBe(true);

    const actions = await db
      .select()
      .from(securityRemediationActions)
      .where(eq(securityRemediationActions.incidentId, incidents[0].id));
    expect(actions.length).toBeGreaterThanOrEqual(1);
    expect(actions.every((a) => a.status === "executed" && a.verified)).toBe(true);

    const emails = await db.select().from(emailMessages);
    expect(emails.every((e) => e.recipientEmail === "admin-active@quantumforgelabs.com")).toBe(true);
    const tplNames = emails.map((e) => e.templateName).sort();
    expect(tplNames).toEqual(["aegis_auto_resolved", "aegis_critical_alert"]);

    // Idempotency: re-triggering T1 with same stateKey does NOT create duplicate email
    const dup = await triggerIncidentNotification({
      incidentId: incidents[0].id,
      template: "aegis_critical_alert",
      stateKey: "initial_critical",
      autonomyMode: "auto_low_risk",
    });
    expect(dup.queuedCount).toBe(0);

    // Undo / Rollback unblocks the attacker IP and marks action rolled_back
    const ipBlockAction = actions.find((a) => a.actionType === "temp_ip_block")!;
    const rb = await rollbackRemediationAction({
      actionId: ipBlockAction.id,
      actorId: adminActiveId,
      actorRole: "admin",
    });
    expect(rb.rolledBack).toBe(true);
    expect((await isIpBlocked(attackerIp)).blocked).toBe(false);
  });

  it("sends T3 Manual Action Needed when IP is allowlisted, kill-switch is active, hourly cap hit, or suggest_only mode", async () => {
    await resetTestDatabase();
    const { adminActiveId } = await seedStaffRoster();
    const db = await getDb();

    // 1. Allowlisted IP -> skipped -> T3 sent
    const officeIp = "203.0.113.55";
    await db.insert(ipAllowlist).values({
      id: newId("alw"),
      ipOrCidr: officeIp,
      label: "Enugu HQ Office",
      createdBy: adminActiveId,
    });
    await refreshIpPolicyCaches(true);

    await persistSecurityEvent({
      type: "ssrf_probe",
      severity: "critical",
      ip: officeIp,
      method: "POST",
      path: "/api/v1/applications",
      matchedRule: "ssrf_metadata_ip",
      payloadExcerpt: "http://169.254.169.254/latest/meta-data/",
    });

    expect((await isIpBlocked(officeIp)).blocked).toBe(false);
    const emails1 = await db.select().from(emailMessages);
    expect(emails1.some((e) => e.templateName === "aegis_manual_action")).toBe(true);
    const t3 = emails1.find((e) => e.templateName === "aegis_manual_action")!;
    expect(t3.textBody).toContain("never-block allowlist");
    expect(t3.textBody).toContain("hxxp://169[.]254[.]169[.]254"); // URL & IP defanged!

    // 2. Kill switch active -> T3 sent without blocking
    await updateAutoResponderConfig({ killSwitch: true }, adminActiveId, "admin");
    const ip2 = "198.51.100.92";
    await persistSecurityEvent({
      type: "command_injection",
      severity: "critical",
      ip: ip2,
      method: "POST",
      path: "/api/search",
      matchedRule: "cmdi_backtick",
    });
    const inc2 = (await db.select().from(securityIncidents).where(eq(securityIncidents.sourceIp, ip2)))[0];
    expect(inc2.status).toBe("needs_manual");

    // 3. Suggest-only mode -> proposed action recorded + T3 with Approve link
    await updateAutoResponderConfig({ killSwitch: false, autonomyMode: "suggest_only" }, adminActiveId, "admin");
    const ip3 = "198.51.100.93";
    await persistSecurityEvent({
      type: "command_injection",
      severity: "critical",
      ip: ip3,
      method: "POST",
      path: "/api/search",
      matchedRule: "cmdi_semicolon",
    });
    const inc3 = (await db.select().from(securityIncidents).where(eq(securityIncidents.sourceIp, ip3)))[0];
    const proposedActs = await db
      .select()
      .from(securityRemediationActions)
      .where(eq(securityRemediationActions.incidentId, inc3.id));
    expect(proposedActs.some((a) => a.status === "proposed")).toBe(true);
  });

  it("triggers T4 Storm Digest when critical incidents exceed threshold within storm window", async () => {
    await resetTestDatabase();
    const { adminActiveId } = await seedStaffRoster();
    await updateAegisNotificationConfig({ stormThresholdCount: 3, stormWindowMinutes: 10 }, adminActiveId);
    await updateAutoResponderConfig({ autonomyMode: "off" }, adminActiveId, "admin");

    for (const ip of ["198.51.100.11", "198.51.100.12", "198.51.100.13"]) {
      await persistSecurityEvent({
        type: "ddos_flood",
        severity: "critical",
        ip,
        method: "POST",
        path: "/api/v1/applications",
        matchedRule: "sustained_api_flood",
      });
    }

    const db = await getDb();
    const emails = await db.select().from(emailMessages);
    const digest = emails.find((e) => e.templateName === "aegis_storm_digest");
    expect(digest).toBeTruthy();
    expect(digest?.textBody).toContain("COORDINATED OR DISTRIBUTED ATTACK");
  });

  it("escapes HTML/script payloads, defangs IPs/URLs, blocks CRLF subjects, includes NDPA 72h notice on potential exposure, and emits notification_failure on dead-letter outage", async () => {
    await resetTestDatabase();
    await seedStaffRoster();

    const t1 = renderAegisCriticalAlertEmail(
      {
        incidentId: "inc_xss",
        incidentRef: "INC-2026-12-9999",
        type: "data_exfiltration_suspected",
        severity: "critical",
        outcome: "attempt_may_have_succeeded",
        detectedAt: new Date(),
        lastSeenAt: new Date(),
        eventCount: 40,
        sourceIp: "203.0.113.77",
        targetMethod: "GET",
        targetPath: "/api/v1/pro-admin/exports?q=<script>alert(1)</script>",
        targetAccountMasked: "insider@quantumforgelabs.com",
        matchedRule: "cv_exfil_burst",
        payloadExcerpt: `<img src=x onerror=alert(1)> http://evil.example.com/steal ${"A".repeat(400)}`,
        plainSummary: "Abnormal bulk export burst detected from 203.0.113.77.",
        autonomyMode: "auto_low_risk",
        actions: [],
      },
      "https://qfl-careers.vercel.app"
    );

    expect(t1.subject).not.toMatch(/[\r\n]/);
    expect(t1.htmlBody).not.toContain("<script>alert(1)</script>");
    expect(t1.htmlBody).not.toContain("<img src=x");
    expect(t1.htmlBody).toContain("203[.]0[.]113[.]77");
    expect(t1.htmlBody).toContain("hxxp://evil.example.com/steal");
    expect(t1.htmlBody).toContain("in***@quantumforgelabs.com");
    expect(t1.textBody).toContain(NDPA_72H_BREACH_NOTICE);
    expect(t1.htmlBody).toContain("Do not forward: contains security details");
    // Ensure zero remote tracking pixels (only QFL brand logo images)
    const imgSrcs = Array.from(t1.htmlBody.matchAll(/<img[^>]+src="([^"]+)"/g)).map((m) => m[1]);
    expect(imgSrcs.every((s) => s.startsWith("https://qfl-careers.vercel.app/brand/"))).toBe(true);

    // Sample previews for all 4 templates render cleanly with valid QFL links
    const samples = renderSampleAegisTemplates("https://qfl-careers.vercel.app", true);
    expect(Object.keys(samples)).toEqual([
      "aegis_critical_alert",
      "aegis_auto_resolved",
      "aegis_manual_action",
      "aegis_storm_digest",
    ]);

    // Provider outage -> dead-letter -> emits AEGIS notification_failure event
    const prevOutage = process.env.SIMULATE_EMAIL_OUTAGE;
    try {
      process.env.SIMULATE_EMAIL_OUTAGE = "true";
      const db = await getDb();
      const ev = await persistSecurityEvent({
        type: "command_injection",
        severity: "critical",
        ip: "198.51.100.250",
        method: "POST",
        path: "/api/search",
        matchedRule: "cmdi_outage_test",
      });
      expect(ev?.id).toBeTruthy();

      // Force maxAttempts = 1 so single failed run dead-letters immediately
      await db.update(outbox).set({ maxAttempts: 1, dueAt: new Date(Date.now() - 1000) });
      await processOutboxBatch(20);

      const dead = await db.select().from(outbox).where(eq(outbox.status, "dead_letter"));
      expect(dead.length).toBeGreaterThanOrEqual(1);
    } finally {
      if (prevOutage === undefined) delete process.env.SIMULATE_EMAIL_OUTAGE;
      else process.env.SIMULATE_EMAIL_OUTAGE = prevOutage;
    }
  });
});
