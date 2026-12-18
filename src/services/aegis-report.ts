import { and, asc, count, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  aegisReports,
  dependencyFindings,
  emailMessages,
  fraudFlags,
  scanFindings,
  securityEvents,
  securityScans,
  users,
} from "@/db/schema";
import { periodLabel, reportBounds, type ReportPeriod } from "@/lib/aegis-report-period";
import type { StaffSession } from "@/lib/auth";
import { newId } from "@/lib/crypto";
import { dispatchEmailMessage } from "@/lib/email";
import { renderLetter } from "@/lib/email-layout";
import { formatWatDateTime, getAppOrigin, isEmailTestSinkOnly, isSecurityEmailDryRun } from "@/lib/env";
import { maskAccountIdentifier } from "@/lib/security/email-defang";
import { DomainError } from "./jobs-service";
import { recordChainedAuditLog } from "./security-events-service";

// AEGIS can merge repeated hits into an existing record. Count distinct records
// by first detection so a later hit cannot move an event between reports.
export async function getReportActivity(period: ReportPeriod, now: Date) {
  const db = await getDb();
  const { start, until } = reportBounds(period);
  const inWindow = (
    col: typeof securityEvents.firstSeen | typeof securityScans.completedAt | typeof fraudFlags.createdAt,
  ) => and(gte(col, start), lt(col, until), lte(col, now));
  const e = securityEvents;
  const s = securityScans;
  const [groups, events, scans, [scanTotal], [fraud]] = await Promise.all([
    db
      .select({ type: e.type, severity: e.severity, status: e.status, total: count() })
      .from(e)
      .where(inWindow(e.firstSeen))
      .groupBy(e.type, e.severity, e.status),
    db
      .select({ type: e.type, severity: e.severity, status: e.status, at: e.firstSeen })
      .from(e)
      .where(inWindow(e.firstSeen))
      .orderBy(desc(e.firstSeen), desc(e.id))
      .limit(8),
    db
      .select({
        id: s.id,
        at: s.completedAt,
        trigger: s.triggerType,
        status: s.status,
        score: s.postureScore,
        critical: s.criticalCount,
        high: s.highCount,
        medium: s.mediumCount,
        low: s.lowCount,
      })
      .from(s)
      .where(inWindow(s.completedAt))
      .orderBy(desc(s.completedAt), desc(s.id))
      .limit(5),
    db.select({ total: count() }).from(s).where(inWindow(s.completedAt)),
    db
      .select({
        total: count(),
        open: sql<number>`count(*) filter (where ${fraudFlags.status} = 'open')`.mapWith(Number),
      })
      .from(fraudFlags)
      .where(inWindow(fraudFlags.createdAt)),
  ]);
  const categories = new Map<string, number>();
  const severity: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  let total = 0,
    active = 0;
  for (const row of groups) {
    total += row.total;
    if (row.status === "active") active += row.total;
    severity[row.severity] = (severity[row.severity] ?? 0) + row.total;
    categories.set(row.type, (categories.get(row.type) ?? 0) + row.total);
  }
  const latest = scans[0];
  const issues = latest
    ? [
        ...(await db
          .select({
            title: dependencyFindings.packageName,
            severity: dependencyFindings.severity,
            detail: dependencyFindings.vulnerabilityTitle,
            fix: dependencyFindings.fixedVersion,
          })
          .from(dependencyFindings)
          .where(eq(dependencyFindings.scanId, latest.id))),
        ...(await db
          .select({
            title: scanFindings.title,
            severity: scanFindings.severity,
            detail: scanFindings.remediation,
            fix: sql<null>`null`,
          })
          .from(scanFindings)
          .where(and(eq(scanFindings.scanId, latest.id), inArray(scanFindings.status, ["warn", "fail"])))),
      ]
    : [];
  const order = ["critical", "high", "medium", "moderate", "low"];
  issues.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return {
    total,
    active,
    severity,
    categories: [...categories].sort((a, b) => b[1] - a[1]).slice(0, 6),
    events,
    scans,
    scanTotal: scanTotal.total,
    fraud,
    issues,
  };
}

async function adminRecipients(ids?: string[]) {
  const db = await getDb();
  return db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true), ids ? inArray(users.id, ids) : undefined))
    .orderBy(asc(users.name));
}

export function deliveryMode() {
  return isSecurityEmailDryRun() ? "dry-run" : isEmailTestSinkOnly() ? "local" : "live";
}

export async function reportRecipients() {
  return (await adminRecipients()).map(({ id, name, email }) => ({
    id,
    name,
    email: maskAccountIdentifier(email),
  }));
}

export async function validateRecipients(ids: string[]) {
  const recipients = await adminRecipients([...new Set(ids)]);
  if (!recipients.length || recipients.length !== ids.length)
    throw new DomainError(
      400,
      "INVALID_RECIPIENTS",
      "Select each active administrator once. Reopen the report to refresh the list.",
    );
  return recipients;
}

export async function sendReport(
  actor: StaffSession,
  recipients: Awaited<ReturnType<typeof validateRecipients>>,
  report: { reportId: string; filename: string; pdfBuffer: Buffer; generatedAt: Date },
  period: ReportPeriod,
  ip: string,
) {
  const db = await getDb();
  const mode = deliveryMode();
  const origin = getAppOrigin();
  const { subject, htmlBody, textBody } = renderLetter(
    {
      subject: `AEGIS • ${period.frequency} security report | ${periodLabel(period)}`,
      section: "AEGIS / Confidential",
      headline: "Your security report is attached.",
      preheader: "Review threat activity, scan findings and recommended actions for QFL Careers.",
      team: "Security",
      blocks: [
        {
          facts: [
            ["Period", periodLabel(period)],
            ["Generated", formatWatDateTime(report.generatedAt)],
          ],
        },
        "Open the attached PDF to review events and scan results. Use the AEGIS dashboard to investigate or assign follow-up.",
        { action: "Open AEGIS", url: origin + "/pro-admin/aegis" },
        { note: "For authorised administrators only. Keep this report internal." },
      ],
    },
    origin,
  );
  const attachment = { filename: report.filename, content: report.pdfBuffer.toString("base64") };
  const failed: string[] = [];
  // Dispatch individually so recipients never see the rest of the mailing list.
  for (const recipient of recipients) {
    const id = newId("emsg");
    await db.insert(emailMessages).values({
      id,
      deliveryKey: report.reportId + ":" + recipient.id,
      sentBy: actor.userId,
      recipientUserId: recipient.id,
      recipientName: recipient.name,
      recipientEmail: recipient.email,
      templateName: "aegis_security_report",
      templateVersion: "1.0",
      subject,
      htmlBody,
      textBody,
      variables: { reportId: report.reportId },
    });
    try {
      const result = await dispatchEmailMessage(id, attachment);
      if (result.status !== "sent") failed.push(recipient.id);
    } catch {
      failed.push(recipient.id);
      await db
        .update(emailMessages)
        .set({ status: "failed", errorMessage: "Report dispatch failed.", updatedAt: new Date() })
        .where(eq(emailMessages.id, id));
    }
  }
  const accepted = recipients.length - failed.length;
  if (accepted && mode === "live")
    await db.update(aegisReports).set({ sentAt: new Date() }).where(eq(aegisReports.id, report.reportId));
  await recordChainedAuditLog({
    actorId: actor.userId,
    actorRole: actor.role,
    action: "aegis:email_report",
    entityType: "aegis_report",
    entityId: report.reportId,
    metadata: { mode, accepted, failed: failed.length },
    ipAddress: ip,
  });
  return { mode, accepted, failed };
}
