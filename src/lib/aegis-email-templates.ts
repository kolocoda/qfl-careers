import { getAppOrigin } from "./env";
import { EMAIL_VERSION, renderLetter, type EmailBlock, type Letter } from "./email-layout";
import { buildPlaybookGuidance, getOutcomeStatement, getThreatPlaybook } from "./aegis-playbooks";
import {
  defangIp,
  defangUrlsInText,
  formatWatTimeOnly,
  formatWatWithUtc,
  getSecurityEnvironmentLabel,
  maskAccountIdentifier,
  sanitizeEmailAttackerField,
  stripHeaderInjection,
} from "./security/email-defang";
import type { SecurityIncidentOutcome } from "@/db/schema";

export type AegisEmailTemplateName =
  | "aegis_critical_alert"
  | "aegis_auto_resolved"
  | "aegis_manual_action"
  | "aegis_storm_digest";

export interface RecordedActionSummary {
  executedAt: Date | string;
  actionLabel: string;
  actionType: string;
  target: string;
  status: "executed" | "proposed" | "failed" | "skipped" | "rolled_back";
  resultDetail: string;
  verified: boolean;
  verificationNote?: string | null;
  errorMessage?: string | null;
  rollbackInstructions?: string | null;
}

export interface IncidentEmailInput {
  incidentId: string;
  incidentRef: string;
  type: string;
  severity: string;
  outcome: SecurityIncidentOutcome;
  detectedAt: Date | string;
  lastSeenAt: Date | string;
  eventCount: number;
  sourceIp: string;
  sourceCountry?: string | null;
  targetMethod?: string | null;
  targetPath?: string | null;
  targetAccountMasked?: string | null;
  matchedRule?: string | null;
  payloadExcerpt?: string | null;
  plainSummary: string;
  autonomyMode: string;
  whySummary?: string;
  verificationSummary?: string;
  stillExposedSummary?: string;
  actions: RecordedActionSummary[];
  isTest?: boolean;
}

export interface StormDigestInput {
  windowMinutes: number;
  incidents: Array<{
    reference: string;
    type: string;
    sourceIp: string;
    targetPath: string | null;
    status: string;
    actionSummary: string;
  }>;
  coordinatedAttackDetected: boolean;
  isTest?: boolean;
}

function buildAegisLinks(origin: string, incidentId: string) {
  const safeId = encodeURIComponent(incidentId);
  return {
    incidentUrl: `${origin}/pro-admin/aegis?tab=incidents&incident=${safeId}`,
    blockedIpsUrl: `${origin}/pro-admin/aegis?tab=blocked`,
    undoUrl: `${origin}/pro-admin/aegis?tab=incidents&incident=${safeId}&action=undo`,
    approveUrl: `${origin}/pro-admin/aegis?tab=incidents&incident=${safeId}&action=approve`,
    falsePositiveUrl: `${origin}/pro-admin/aegis?tab=incidents&incident=${safeId}&action=false_positive`,
    settingsUrl: `${origin}/pro-admin/aegis?tab=notifications`,
  };
}

function safeDetailFacts(input: IncidentEmailInput): [string, string][] {
  const pb = getThreatPlaybook(input.type);
  const ipDefanged = defangIp(input.sourceIp);
  const country = sanitizeEmailAttackerField(input.sourceCountry || "Unknown / unmapped", 60);
  const method = sanitizeEmailAttackerField(input.targetMethod || "HTTP", 12).toUpperCase();
  const path = defangUrlsInText(sanitizeEmailAttackerField(input.targetPath || "/", 160));
  const rule = sanitizeEmailAttackerField(input.matchedRule || "aegis_policy_rule", 100);
  const account = input.targetAccountMasked
    ? maskAccountIdentifier(input.targetAccountMasked)
    : "None / unauthenticated";

  return [
    ["Incident", stripHeaderInjection(input.incidentRef, 40)],
    ["Type", pb.label],
    ["Severity", input.severity.toUpperCase()],
    ["First seen / last seen", `${formatWatWithUtc(input.detectedAt)} / ${formatWatWithUtc(input.lastSeenAt)}`],
    ["Events in incident", String(input.eventCount)],
    ["Source", `${ipDefanged} (${country})`],
    ["Target", `${method} ${path}`],
    ["Account involved", account],
    ["Detection rule", rule],
  ];
}

function safePayloadExcerpt(raw: string | null | undefined): string {
  return defangUrlsInText(sanitizeEmailAttackerField(raw, 200));
}

function formatActionRows(actions: RecordedActionSummary[]): string[][] {
  return actions.map((a) => [
    `${formatWatTimeOnly(a.executedAt)} WAT`,
    a.actionLabel,
    defangUrlsInText(defangIp(a.target)),
    a.status === "executed"
      ? "Success"
      : a.status === "proposed"
      ? "Proposed (awaiting approval)"
      : a.status === "skipped"
      ? `Skipped: ${sanitizeEmailAttackerField(a.resultDetail || a.errorMessage, 100)}`
      : a.status === "rolled_back"
      ? "Rolled back"
      : `Failed: ${sanitizeEmailAttackerField(a.errorMessage || a.resultDetail, 100)}`,
    a.verified
      ? sanitizeEmailAttackerField(a.verificationNote || "Verified", 100)
      : a.status === "executed"
      ? "Pending check"
      : "—",
  ]);
}

/**
 * T1: CRITICAL ALERT (Action Required)
 */
export function renderAegisCriticalAlertEmail(input: IncidentEmailInput, origin = getAppOrigin()) {
  const env = getSecurityEnvironmentLabel();
  const pb = buildPlaybookGuidance({
    type: input.type,
    targetPath: input.targetPath ?? null,
    outcome: input.outcome,
  });
  const links = buildAegisLinks(origin, input.incidentId);
  const appName = "QFL Careers";
  // Subject uses ONLY enumerated labels + incident ref (never attacker-controlled text)
  const subject = stripHeaderInjection(
    `[CRITICAL] [${env}] ${pb.label} on ${appName}, action required (${input.incidentRef})`
  );
  const cleanSummary = defangUrlsInText(sanitizeEmailAttackerField(input.plainSummary, 400));

  const blocks: EmailBlock[] = [
    { severityBanner: { tone: "critical", label: "CRITICAL THREAT DETECTED", environment: env } },
    { heading: "What happened" },
    cleanSummary,
    { heading: "Outcome" },
    { note: getOutcomeStatement(input.outcome) },
    { heading: "The details" },
    { facts: safeDetailFacts(input) },
    { codeBlock: { label: "Payload sample (escaped, truncated)", content: safePayloadExcerpt(input.payloadExcerpt) } },
    { heading: "What AEGIS has done so far" },
    input.actions.length > 0
      ? {
          table: {
            headers: ["Time (WAT)", "Action", "Target", "Result", "Verified"],
            rows: formatActionRows(input.actions),
          },
        }
      : `No automatic action has been taken yet (AI Responder mode: ${input.autonomyMode}).`,
    { heading: "What you need to do now" },
    { orderedList: pb.recommendedSteps },
    { heading: "Where to fix it" },
    { orderedList: pb.whereToFix },
    { heading: "How to stop it" },
    { orderedList: pb.immediateStop },
    {
      actions: [
        { label: "Open incident in AEGIS", url: links.incidentUrl, primary: true },
        { label: "View blocked IPs", url: links.blockedIpsUrl },
      ],
    },
    "Links require you to be signed in as an Admin. Sensitive actions require Passkey Step-Up verification.",
  ];

  const letter: Letter = {
    subject,
    preheader: cleanSummary.slice(0, 140),
    section: "AEGIS Critical Alert",
    headline: `${pb.label} (${input.incidentRef})`,
    blocks,
    team: "AEGIS Security",
    securityFooter: { settingsUrl: links.settingsUrl },
  };

  const rendered = renderLetter(letter, origin, Boolean(input.isTest));
  return {
    templateName: "aegis_critical_alert" as const,
    templateVersion: EMAIL_VERSION,
    ...rendered,
  };
}

/**
 * T2: AUTO-RESOLVED BY AEGIS AI
 */
export function renderAegisAutoResolvedEmail(input: IncidentEmailInput, origin = getAppOrigin()) {
  const env = getSecurityEnvironmentLabel();
  const pb = buildPlaybookGuidance({
    type: input.type,
    targetPath: input.targetPath ?? null,
    outcome: input.outcome,
  });
  const links = buildAegisLinks(origin, input.incidentId);
  const subject = stripHeaderInjection(
    `[RESOLVED by AEGIS AI] [${env}] ${pb.label} (${input.incidentRef})`
  );
  const cleanSummary = defangUrlsInText(sanitizeEmailAttackerField(input.plainSummary, 400));
  const rollbackNotes = input.actions
    .filter((a) => a.status === "executed" && a.rollbackInstructions)
    .map((a) => a.rollbackInstructions!)
    .join("; ");

  const blocks: EmailBlock[] = [
    {
      severityBanner: {
        tone: "resolved",
        label: "THREAT CONTAINED AUTOMATICALLY — NO IMMEDIATE ACTION REQUIRED (REVIEW RECOMMENDED)",
        environment: env,
      },
    },
    { heading: "What happened" },
    cleanSummary,
    { heading: "What AEGIS AI did (from the verified action log)" },
    input.actions.length > 0
      ? {
          table: {
            headers: ["Time (WAT)", "Action", "Target", "Result", "Verified"],
            rows: formatActionRows(input.actions),
          },
        }
      : "No remediation actions were recorded for this incident.",
    { heading: "Why it acted" },
    defangUrlsInText(
      sanitizeEmailAttackerField(
        input.whySummary ||
          `Matched rule ${input.matchedRule || "aegis_policy"} at ${input.severity.toUpperCase()} severity under autonomy policy ${input.autonomyMode}.`,
        400
      )
    ),
    { heading: "Verification" },
    sanitizeEmailAttackerField(
      input.verificationSummary || "AEGIS verified all applied containment controls are active in database and policy caches.",
      300
    ),
    { heading: "What we still recommend you do" },
    { orderedList: [...pb.rootCauseFix, ...pb.whereToFix] },
    { heading: "If this was a mistake" },
    `If this was a legitimate user or a false positive, undo the containment actions in AEGIS (requires sign-in and Passkey Step-Up). ${
      rollbackNotes ? `Undo restores: ${rollbackNotes}.` : ""
    }`,
    {
      actions: [
        { label: "Review incident", url: links.incidentUrl, primary: true },
        { label: "Undo actions", url: links.undoUrl },
        { label: "Mark as false positive", url: links.falsePositiveUrl },
      ],
    },
  ];

  const letter: Letter = {
    subject,
    preheader: "AEGIS contained this threat automatically. Here is exactly what it did.",
    section: "AEGIS Auto-Containment",
    headline: `Threat contained: ${pb.label} (${input.incidentRef})`,
    blocks,
    team: "AEGIS Security",
    securityFooter: { settingsUrl: links.settingsUrl },
  };

  const rendered = renderLetter(letter, origin, Boolean(input.isTest));
  return {
    templateName: "aegis_auto_resolved" as const,
    templateVersion: EMAIL_VERSION,
    ...rendered,
  };
}

/**
 * T3: MANUAL ACTION NEEDED (auto-containment failed, partial, or not permitted)
 */
export function renderAegisManualActionEmail(input: IncidentEmailInput, origin = getAppOrigin()) {
  const env = getSecurityEnvironmentLabel();
  const pb = buildPlaybookGuidance({
    type: input.type,
    targetPath: input.targetPath ?? null,
    outcome: input.outcome,
  });
  const links = buildAegisLinks(origin, input.incidentId);
  const subject = stripHeaderInjection(
    `[CRITICAL, MANUAL ACTION NEEDED] [${env}] AEGIS could not fully contain ${pb.label} (${input.incidentRef})`
  );
  const cleanSummary = defangUrlsInText(sanitizeEmailAttackerField(input.plainSummary, 400));

  const actionButtons: Array<{ label: string; url: string; primary?: boolean }> = [
    { label: "Open incident in AEGIS", url: links.incidentUrl, primary: true },
  ];
  if (input.autonomyMode === "suggest_only" || input.actions.some((a) => a.status === "proposed")) {
    actionButtons.push({ label: "Approve proposed actions", url: links.approveUrl });
  } else {
    actionButtons.push({ label: "View blocked IPs", url: links.blockedIpsUrl });
  }

  const blocks: EmailBlock[] = [
    {
      severityBanner: {
        tone: "warning",
        label: "AUTOMATIC CONTAINMENT INCOMPLETE — HUMAN ACTION REQUIRED NOW",
        environment: env,
      },
    },
    { heading: "What happened" },
    cleanSummary,
    { heading: "Outcome" },
    { note: getOutcomeStatement(input.outcome) },
    { heading: "The details" },
    { facts: safeDetailFacts(input) },
    { codeBlock: { label: "Payload sample (escaped, truncated)", content: safePayloadExcerpt(input.payloadExcerpt) } },
    { heading: "What AEGIS tried" },
    input.actions.length > 0
      ? {
          table: {
            headers: ["Time (WAT)", "Action", "Target", "Result / Reason", "Verified"],
            rows: formatActionRows(input.actions),
          },
        }
      : `No actions were executed (AI Responder mode: ${input.autonomyMode}).`,
    { heading: "What is still exposed" },
    sanitizeEmailAttackerField(
      input.stillExposedSummary ||
        "Automatic containment did not complete. The attacking source or targeted asset may still be exposed until an administrator intervenes.",
      350
    ),
    { heading: "Do this now" },
    { orderedList: pb.recommendedSteps },
    { heading: "Where to fix it" },
    { orderedList: pb.whereToFix },
    { heading: "How to stop it" },
    { orderedList: pb.immediateStop },
    { actions: actionButtons },
    "Links require Admin sign-in and Passkey Step-Up verification before any action is executed.",
  ];

  const letter: Letter = {
    subject,
    preheader: `Manual intervention required for ${input.incidentRef} — automatic containment incomplete.`,
    section: "AEGIS Manual Action Needed",
    headline: `Manual containment needed: ${pb.label} (${input.incidentRef})`,
    blocks,
    team: "AEGIS Security",
    securityFooter: { settingsUrl: links.settingsUrl },
  };

  const rendered = renderLetter(letter, origin, Boolean(input.isTest));
  return {
    templateName: "aegis_manual_action" as const,
    templateVersion: EMAIL_VERSION,
    ...rendered,
  };
}

/**
 * T4: STORM DIGEST
 */
export function renderAegisStormDigestEmail(input: StormDigestInput, origin = getAppOrigin()) {
  const env = getSecurityEnvironmentLabel();
  const count = input.incidents.length;
  const appName = "QFL Careers";
  const subject = stripHeaderInjection(
    `[CRITICAL] [${env}] ${count} critical incidents in ${input.windowMinutes} minutes (${appName})`
  );
  const links = buildAegisLinks(origin, "digest");

  const rows = input.incidents.map((inc) => [
    stripHeaderInjection(inc.reference, 32),
    getThreatPlaybook(inc.type).label,
    defangIp(inc.sourceIp),
    defangUrlsInText(sanitizeEmailAttackerField(inc.targetPath || "/", 80)),
    inc.status,
    sanitizeEmailAttackerField(inc.actionSummary, 90),
  ]);

  const blocks: EmailBlock[] = [
    {
      severityBanner: {
        tone: "critical",
        label: `ALERT STORM DIGEST — ${count} CRITICAL INCIDENTS IN ${input.windowMinutes} MINUTES`,
        environment: env,
      },
    },
    input.coordinatedAttackDetected
      ? {
          note: "POSSIBLE COORDINATED OR DISTRIBUTED ATTACK: Multiple distinct source IPs targeted the same platform route within a short window.",
        }
      : `AEGIS detected ${count} critical security incidents within ${input.windowMinutes} minutes. Individual alert emails are temporarily grouped into this digest to prevent alert storms, and will resume automatically once volume drops.`,
    { heading: "Incidents in this window" },
    {
      table: {
        headers: ["Ref", "Type", "Source", "Target", "Status", "AI Action"],
        rows,
      },
    },
    {
      actions: [
        { label: "Open AEGIS Security Centre", url: `${origin}/pro-admin/aegis?tab=incidents`, primary: true },
        { label: "View blocked IPs", url: links.blockedIpsUrl },
      ],
    },
  ];

  const letter: Letter = {
    subject,
    preheader: `${count} critical incidents detected in ${input.windowMinutes} minutes on ${appName}.`,
    section: "AEGIS Storm Digest",
    headline: `${count} critical security incidents in ${input.windowMinutes} minutes`,
    blocks,
    team: "AEGIS Security",
    securityFooter: { settingsUrl: links.settingsUrl },
  };

  const rendered = renderLetter(letter, origin, Boolean(input.isTest));
  return {
    templateName: "aegis_storm_digest" as const,
    templateVersion: EMAIL_VERSION,
    ...rendered,
  };
}

/**
 * Generates sample data and rendered previews for all 4 AEGIS templates (for admin preview & test send).
 */
export function renderSampleAegisTemplates(origin = getAppOrigin(), isTest = true) {
  const now = new Date();
  const sampleIncident: IncidentEmailInput = {
    incidentId: "inc_sample_preview",
    incidentRef: "INC-2026-12-0042",
    type: "sql_injection",
    severity: "critical",
    outcome: "attempt_blocked",
    detectedAt: new Date(now.getTime() - 4 * 60_000),
    lastSeenAt: now,
    eventCount: 312,
    sourceIp: "203.0.113.45",
    sourceCountry: "Unknown / External",
    targetMethod: "POST",
    targetPath: "/api/search",
    targetAccountMasked: null,
    matchedRule: "sqli_union_select",
    payloadExcerpt: "' UNION SELECT password_hash FROM users --",
    plainSummary:
      "An attacker at 203.0.113.45 sent 312 SQL injection requests to POST /api/search in 4 minutes. AEGIS rejected all requests at the validation layer.",
    autonomyMode: "auto_low_risk",
    whySummary:
      "Matched rule sqli_union_select at CRITICAL severity (96% confidence) under autonomy policy auto_low_risk.",
    verificationSummary:
      "Verified IP block is active in blocked_ips and policy cache, and tightened rate limit is enforced.",
    stillExposedSummary:
      "Source IP 203.0.113.45 is on the never-block allowlist; automatic IP blocking was skipped by policy.",
    actions: [
      {
        executedAt: now,
        actionLabel: "Temporary IP block (24h)",
        actionType: "temp_ip_block",
        target: "203.0.113.45",
        status: "executed",
        resultDetail: "Blocked IP for 24 hours",
        verified: true,
        verificationNote: "Active in blocked_ips",
        rollbackInstructions: "Removes 24h temporary IP block on 203[.]0[.]113[.]45",
      },
      {
        executedAt: now,
        actionLabel: "Tighten IP rate limit",
        actionType: "tighten_rate_limit",
        target: "203.0.113.45",
        status: "executed",
        resultDetail: "Strict 2 req/min cap active",
        verified: true,
        verificationNote: "Active in rate-limit policy",
        rollbackInstructions: "Restores standard rate limit for 203[.]0[.]113[.]45",
      },
    ],
    isTest,
  };

  const t1 = renderAegisCriticalAlertEmail(sampleIncident, origin);
  const t2 = renderAegisAutoResolvedEmail(sampleIncident, origin);
  const t3 = renderAegisManualActionEmail(
    {
      ...sampleIncident,
      actions: [
        {
          executedAt: now,
          actionLabel: "Temporary IP block (24h)",
          actionType: "temp_ip_block",
          target: "203.0.113.45",
          status: "skipped",
          resultDetail: "IP is on the never-block allowlist",
          verified: false,
        },
      ],
    },
    origin
  );
  const t4 = renderAegisStormDigestEmail(
    {
      windowMinutes: 10,
      coordinatedAttackDetected: true,
      incidents: [
        {
          reference: "INC-2026-12-0042",
          type: "sql_injection",
          sourceIp: "203.0.113.45",
          targetPath: "/api/search",
          status: "resolved_auto",
          actionSummary: "IP blocked (24h) + rate limit tightened",
        },
        {
          reference: "INC-2026-12-0043",
          type: "brute_force",
          sourceIp: "198.51.100.88",
          targetPath: "/api/v1/pro-admin/auth/login",
          status: "needs_manual",
          actionSummary: "Hourly auto-action cap reached",
        },
        {
          reference: "INC-2026-12-0044",
          type: "command_injection",
          sourceIp: "192.0.2.19",
          targetPath: "/api/v1/applications",
          status: "resolved_auto",
          actionSummary: "IP blocked (24h)",
        },
      ],
      isTest,
    },
    origin
  );

  return {
    aegis_critical_alert: t1,
    aegis_auto_resolved: t2,
    aegis_manual_action: t3,
    aegis_storm_digest: t4,
  };
}
