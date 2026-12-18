/**
 * Dev-only AEGIS Demo Data Seeder (Phase 6.3F).
 * Populates realistic (clearly synthetic) security events, blocked IPs, fraud flags,
 * and an initial security scan so the AEGIS Security Command Centre can be previewed locally.
 * Strictly disabled when APP_ENV === 'production'.
 */
import { getDb, closeDb } from "./client";
import { aegisSettings, applications, blockedIps, fraudFlags } from "./schema";
import { newId } from "@/lib/crypto";
import { persistSecurityEvent } from "@/services/security-events-service";
import { runAegisSecurityScan } from "@/services/aegis-service";

async function run() {
  if (process.env.APP_ENV === "production") {
    console.error("Refusing to seed AEGIS demo data in production.");
    process.exit(1);
  }

  const db = await getDb();

  // 1. Seed a handful of realistic synthetic attack telemetry events (all RFC 5737 TEST-NET IPs)
  const sampleEvents = [
    {
      type: "failed_login" as const,
      severity: "low" as const,
      ip: "198.51.100.42",
      method: "POST",
      path: "/api/v1/pro-admin/auth/login",
      userAgent: "Mozilla/5.0 (Demo Test Client)",
      matchedRule: "invalid_credentials",
      payloadExcerpt: "failures=2 distinct_accounts=1",
      status: "active" as const,
    },
    {
      type: "sql_injection" as const,
      severity: "high" as const,
      ip: "203.0.113.19",
      method: "GET",
      path: "/api/search",
      userAgent: "sqlmap/1.8",
      matchedRule: "sqli_union_select",
      payloadExcerpt: "q=engineer' UNION SELECT password_hash FROM users--",
      status: "resolved" as const,
    },
    {
      type: "xss_payload" as const,
      severity: "high" as const,
      ip: "203.0.113.88",
      method: "POST",
      path: "/api/v1/applications",
      userAgent: "Mozilla/5.0 (Security Probe)",
      matchedRule: "xss_script_tag",
      payloadExcerpt: "<script>alert(1)</script> (escaped safely)",
      status: "resolved" as const,
    },
    {
      type: "honeypot_triggered" as const,
      severity: "high" as const,
      ip: "192.0.2.77",
      method: "GET",
      path: "/wp-admin/install.php",
      userAgent: "Nikto/2.5.0",
      matchedRule: "honeypot_endpoint",
      payloadExcerpt: "/wp-admin/install.php",
      status: "blocked" as const,
    },
    {
      type: "suspicious_pdf" as const,
      severity: "high" as const,
      ip: "198.51.100.99",
      method: "POST",
      path: "/api/v1/attempts/upload",
      userAgent: "Mozilla/5.0",
      matchedRule: "/JavaScript",
      payloadExcerpt: "cv_obfuscated.pdf: Active /JavaScript action blocked in sandbox",
      status: "acknowledged" as const,
    },
  ];

  for (const ev of sampleEvents) {
    await persistSecurityEvent(ev);
  }

  // 2. Seed sample blocked IP with expiry
  await db
    .insert(blockedIps)
    .values({
      id: newId("blk"),
      ipOrCidr: "192.0.2.77",
      reason: "Auto-blocked after honeypot_triggered (/wp-admin/install.php)",
      createdBy: "auto",
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      status: "active",
    })
    .onConflictDoNothing();

  // 3. Seed sample fraud flag linked to an existing application if present
  const [sampleApp] = await db.select({ id: applications.id }).from(applications).limit(1);
  if (sampleApp) {
    await db
      .insert(fraudFlags)
      .values({
        id: newId("frd"),
        applicationId: sampleApp.id,
        flagType: "bot_timing",
        severity: "medium",
        reason: "[Demo] Submission timing anomaly flagged for analyst review (1.4s form completion).",
        evidenceJson: { elapsedMs: 1400, demo: true },
        status: "open",
      })
      .onConflictDoNothing();
  }

  // 4. Record an initial real security scan & last weekly report timestamp
  await runAegisSecurityScan(null, "startup");
  await db
    .insert(aegisSettings)
    .values({
      key: "last_weekly_report_sent_at",
      value: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .onConflictDoUpdate({
      target: aegisSettings.key,
      set: { value: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(), updatedAt: new Date() },
    });

  console.log("AEGIS dev demo telemetry seeded cleanly.");
  await closeDb();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
