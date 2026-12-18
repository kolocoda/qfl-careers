import { describe, expect, it } from "vitest";
import { getDb, resetTestDatabase } from "@/db/client";
import { ipAllowlist, users } from "@/db/schema";
import { newId } from "@/lib/crypto";
import { listAiModels } from "@/services/ai-models-service";
import {
  isIpBlocked,
  persistSecurityEvent,
  refreshIpPolicyCaches,
} from "@/services/security-events-service";
import {
  analyzeAndRespondToThreatWithAi,
  getAiDefenseConfig,
  listAiDefenseLogs,
  updateAiDefenseConfig,
} from "@/services/aegis-ai-defense-service";

describe("AEGIS Autonomous AI Defense (6 Luna / gpt-6-luna)", () => {
  it("seeds 6 Luna (gpt-6-luna) in ai_models, analyzes threats, auto-blocks attackers, and protects allowlisted IPs", async () => {
    await resetTestDatabase();

    // 1. Verify 6 Luna model is available in Settings / ai_models
    const models = await listAiModels({ includeDisabled: true });
    const luna = models.find((m) => m.id === "luna");
    expect(luna).toBeTruthy();
    expect(luna?.displayName).toBe("6 Luna");
    expect(luna?.providerModelId).toBe("gpt-6-luna");
    expect(luna?.enabled).toBe(true);

    // 2. Verify default AI Defense config uses 6 Luna
    const cfg = await getAiDefenseConfig();
    expect(cfg.config.enabled).toBe(true);
    expect(cfg.providerModelId).toBe("gpt-6-luna");

    // 3. Persist a critical threat from an external attacker IP and run AI defense
    const attackerIp = "198.51.100.77";
    const ev = await persistSecurityEvent({
      type: "command_injection",
      severity: "critical",
      ip: attackerIp,
      method: "POST",
      path: "/api/v1/applications",
      matchedRule: "cmdi_shell_chain",
      payloadExcerpt: "; cat /etc/passwd",
      userAgent: "sqlmap/1.8",
    });
    expect(ev?.id).toBeTruthy();

    const decision = await analyzeAndRespondToThreatWithAi({
      eventId: ev!.id,
      ip: attackerIp,
      type: "command_injection",
      severity: "critical",
      method: "POST",
      path: "/api/v1/applications",
      matchedRule: "cmdi_shell_chain",
      payloadExcerpt: "; cat /etc/passwd",
      userAgent: "sqlmap/1.8",
      count: 1,
      forceRun: true,
    });
    expect(decision).toBeTruthy();
    expect(decision?.providerModelId).toBe("gpt-6-luna");
    expect(decision?.autoExecuted).toBe(true);
    expect(decision?.actionTaken).toMatch(/^blocked_ip_/);
    expect((await isIpBlocked(attackerIp)).blocked).toBe(true);

    // 4. Allowlisted IP must NEVER be auto-blocked by AI defense
    const officeIp = "203.0.113.10";
    const db = await getDb();
    await db.insert(ipAllowlist).values({
      id: newId("alw"),
      ipOrCidr: officeIp,
      label: "QFL Enugu HQ",
      createdBy: "admin",
    });
    await refreshIpPolicyCaches(true);
    const evOffice = await persistSecurityEvent({
      type: "sql_injection",
      severity: "high",
      ip: officeIp,
      method: "GET",
      path: "/api/search",
      matchedRule: "sqli_union",
      payloadExcerpt: "' UNION SELECT 1--",
    });
    const officeDecision = await analyzeAndRespondToThreatWithAi({
      eventId: evOffice!.id,
      ip: officeIp,
      type: "sql_injection",
      severity: "high",
      method: "GET",
      path: "/api/search",
      matchedRule: "sqli_union",
      payloadExcerpt: "' UNION SELECT 1--",
      userAgent: "Mozilla/5.0",
      count: 1,
      forceRun: true,
    });
    expect(officeDecision?.autoExecuted).toBe(false);
    expect(officeDecision?.actionTaken).toBe("skipped_allowlisted_ip");
    expect((await isIpBlocked(officeIp)).blocked).toBe(false);

    // 5. Verify logs & toggle to advisory mode
    const logs = await listAiDefenseLogs(10);
    expect(logs.length).toBeGreaterThanOrEqual(2);
    await db.insert(users).values({
      id: "admin_1",
      email: "aegis-test@quantumforgelabs.com",
      name: "AEGIS Test Admin",
      role: "admin",
      passwordHash: "test-hash",
    });
    const updated = await updateAiDefenseConfig({
      enabled: false,
      actorId: "admin_1",
      actorRole: "admin",
    });
    expect(updated.enabled).toBe(false);
  });
});
