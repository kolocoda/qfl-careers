import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  applications,
  emailMessages,
  notificationReads,
  outbox,
  postings,
  roleProfiles,
  securityIncidents,
  users,
} from "@/db/schema";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { getScopedRequisitionIds, type StaffSession } from "@/lib/auth";

export type NotificationCategory = "applicant" | "job" | "security";
export type NotificationSeverity = "info" | "warning" | "critical";

export interface StaffNotificationItem {
  key: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  summary: string;
  href: string;
  createdAt: string;
  isRead: boolean;
}

export interface NotificationsSummary {
  items: StaffNotificationItem[];
  unreadCount: number;
  countsByCategory: {
    all: number;
    applicant: number;
    job: number;
    security: number;
  };
  availableCategories: NotificationCategory[];
  readBefore: string;
}

const LOOKBACK_DAYS = 30;
const NOTIFICATION_KEY_REGEX = /^(app|job|inc):[a-zA-Z0-9_-]{3,80}$/;

function safeJobTopicSummary(topic: string): { title: string; summary: string } {
  switch (topic) {
    case "send_email":
      return {
        title: "Email delivery job requires attention",
        summary: "An outbound transactional email job exhausted retries or failed in the pipeline.",
      };
    case "scan_document":
      return {
        title: "CV security scan job failed",
        summary: "A PDF sanitation or malware verification job failed in the background pipeline.",
      };
    case "evaluate_application":
      return {
        title: "AI rubric evaluation job failed",
        summary: "An automated candidate evaluation job encountered a pipeline error.",
      };
    case "verify_claims":
      return {
        title: "Claim verification job failed",
        summary: "A background candidate verification job failed in the outbox.",
      };
    case "purge_storage_object":
    case "cleanup_abandoned":
      return {
        title: "Retention cleanup job failed",
        summary: "A scheduled storage cleanup or retention task failed in the outbox.",
      };
    default:
      return {
        title: "Background pipeline job failed",
        summary: "A background queue task requires inspection in Pipeline & Audit.",
      };
  }
}

function safeIncidentSummary(row: {
  reference: string;
  type: string;
  severity: string;
  status: string;
  targetMethod: string | null;
  targetPath: string | null;
}): { severity: NotificationSeverity; title: string; summary: string } {
  const typeLabel = row.type.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const sev: NotificationSeverity =
    row.severity === "critical" ? "critical" : row.severity === "high" || row.severity === "medium" ? "warning" : "info";

  const statusLabel =
    row.status === "resolved_auto" || row.status === "contained"
      ? "Auto-contained by AEGIS"
      : row.status === "needs_manual"
        ? "Manual action required"
        : row.status.replaceAll("_", " ");

  const target = row.targetPath ? ` on ${row.targetMethod || "REQ"} ${row.targetPath}` : "";
  return {
    severity: sev,
    title: `${row.reference} · ${typeLabel}`,
    summary: `${row.severity.toUpperCase()} threat${target} — ${statusLabel}.`,
  };
}

function getAvailableCategories(session: StaffSession): NotificationCategory[] {
  const caps = getAdminCapabilities(session);
  const list: NotificationCategory[] = ["applicant"];
  if (caps.canViewPipeline) list.push("job");
  if (caps.canViewAegis) list.push("security");
  return list;
}

async function fetchDerivedItems(
  session: StaffSession,
  windowStart: Date,
  limitPerSource: number
): Promise<Omit<StaffNotificationItem, "isRead">[]> {
  const db = await getDb();
  const caps = getAdminCapabilities(session);
  const scopedReqIds = await getScopedRequisitionIds(session);

  // 1a. Job applications (strictly scoped)
  const appPromise = (() => {
    if (scopedReqIds !== null && scopedReqIds.length === 0) {
      return Promise.resolve([]);
    }
    const baseWhere = and(
      eq(applications.intakeType, "application"),
      isNull(applications.deletedAt),
      gte(applications.createdAt, windowStart),
      ...(scopedReqIds !== null ? [inArray(applications.requisitionId, scopedReqIds)] : [])
    );
    return db
      .select({
        id: applications.id,
        receiptRef: applications.receiptRef,
        contactSnapshot: applications.contactSnapshot,
        roleTitle: roleProfiles.title,
        createdAt: applications.createdAt,
      })
      .from(applications)
      .leftJoin(postings, eq(postings.id, applications.postingId))
      .leftJoin(roleProfiles, eq(roleProfiles.id, postings.profileId))
      .where(baseWhere)
      .orderBy(desc(applications.createdAt))
      .limit(limitPerSource);
  })();

  // 1b. POS Interest entries (ONLY if allRequisitionsAccess / admin)
  const interestPromise = caps.canViewPosInterest
    ? db
        .select({
          id: applications.id,
          receiptRef: applications.receiptRef,
          contactSnapshot: applications.contactSnapshot,
          roleTitle: roleProfiles.title,
          createdAt: applications.createdAt,
        })
        .from(applications)
        .leftJoin(postings, eq(postings.id, applications.postingId))
        .leftJoin(roleProfiles, eq(roleProfiles.id, postings.profileId))
        .where(
          and(
            eq(applications.intakeType, "interest"),
            isNull(applications.deletedAt),
            gte(applications.createdAt, windowStart)
          )
        )
        .orderBy(desc(applications.createdAt))
        .limit(limitPerSource)
    : Promise.resolve([]);

  // 2. Actionable pipeline / outbox failures (ONLY when canViewPipeline)
  const jobPromise = caps.canViewPipeline
    ? db
        .select({
          id: outbox.id,
          topic: outbox.topic,
          status: outbox.status,
          payload: outbox.payload,
          createdAt: outbox.createdAt,
        })
        .from(outbox)
        .where(and(inArray(outbox.status, ["failed", "dead_letter"]), gte(outbox.createdAt, windowStart)))
        .orderBy(desc(outbox.createdAt))
        .limit(limitPerSource)
    : Promise.resolve([]);

  // 3. AEGIS security incidents (ONLY when canViewAegis — recruiters NEVER see security data)
  const incidentPromise = caps.canViewAegis
    ? db
        .select({
          id: securityIncidents.id,
          reference: securityIncidents.reference,
          type: securityIncidents.type,
          severity: securityIncidents.severity,
          status: securityIncidents.status,
          targetMethod: securityIncidents.targetMethod,
          targetPath: securityIncidents.targetPath,
          createdAt: securityIncidents.createdAt,
        })
        .from(securityIncidents)
        .where(gte(securityIncidents.createdAt, windowStart))
        .orderBy(desc(securityIncidents.createdAt))
        .limit(limitPerSource)
    : Promise.resolve([]);

  const [appRows, interestRows, jobRows, incidentRows] = await Promise.all([
    appPromise,
    interestPromise,
    jobPromise,
    incidentPromise,
  ]);

  // For non-admin recruiters, exclude send_email failures tied to AEGIS security alerts or staff notices
  let restrictedMailIds = new Set<string>();
  if (session.role !== "admin" && jobRows.length > 0) {
    const emailIds = jobRows
      .filter((j) => j.topic === "send_email" && typeof j.payload?.emailMessageId === "string")
      .map((j) => j.payload.emailMessageId as string);
    if (emailIds.length > 0) {
      const mailMeta = await db
        .select({ id: emailMessages.id, templateName: emailMessages.templateName })
        .from(emailMessages)
        .where(inArray(emailMessages.id, emailIds));
      restrictedMailIds = new Set(
        mailMeta
          .filter((m) => m.templateName.startsWith("aegis_") || m.templateName.startsWith("staff_") || m.templateName.startsWith("passkey_") || m.templateName.startsWith("password_"))
          .map((m) => m.id)
      );
    }
  }

  const derived: Omit<StaffNotificationItem, "isRead">[] = [];

  for (const r of appRows) {
    const applicantName = r.contactSnapshot?.fullName || "Candidate";
    const roleLabel = r.roleTitle ? ` for ${r.roleTitle}` : "";
    derived.push({
      key: `app:${r.id}`,
      category: "applicant",
      severity: "info",
      title: `New application · ${applicantName}`,
      summary: `${applicantName} applied${roleLabel} (${r.receiptRef}).`,
      href: `/pro-admin/applications/${r.id}`,
      createdAt: r.createdAt.toISOString(),
    });
  }

  for (const r of interestRows) {
    const applicantName = r.contactSnapshot?.fullName || "Candidate";
    const roleLabel = r.roleTitle ? ` for ${r.roleTitle}` : "";
    derived.push({
      key: `app:${r.id}`,
      category: "applicant",
      severity: "info",
      title: `POS Interest · ${applicantName}`,
      summary: `${applicantName} registered POS interest${roleLabel} (${r.receiptRef}).`,
      href: "/pro-admin/interest",
      createdAt: r.createdAt.toISOString(),
    });
  }

  for (const r of jobRows) {
    if (session.role !== "admin" && r.topic === "send_email") {
      const mailId = typeof r.payload?.emailMessageId === "string" ? r.payload.emailMessageId : "";
      if (mailId && restrictedMailIds.has(mailId)) continue;
    }
    const copy = safeJobTopicSummary(r.topic);
    derived.push({
      key: `job:${r.id}`,
      category: "job",
      severity: r.status === "dead_letter" ? "critical" : "warning",
      title: copy.title,
      summary: copy.summary,
      href: "/pro-admin/pipeline",
      createdAt: r.createdAt.toISOString(),
    });
  }

  for (const r of incidentRows) {
    const copy = safeIncidentSummary(r);
    derived.push({
      key: `inc:${r.id}`,
      category: "security",
      severity: copy.severity,
      title: copy.title,
      summary: copy.summary,
      href: "/pro-admin/aegis",
      createdAt: r.createdAt.toISOString(),
    });
  }

  derived.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return derived;
}

export async function listStaffNotifications(
  session: StaffSession,
  options?: {
    category?: "all" | NotificationCategory;
    unreadOnly?: boolean;
    limit?: number;
  }
): Promise<NotificationsSummary> {
  const db = await getDb();
  const windowStart = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

  const [userRow] = await db
    .select({ notificationsReadBefore: users.notificationsReadBefore })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);
  const readBefore = userRow?.notificationsReadBefore ?? new Date(0);

  const [readRows, derived] = await Promise.all([
    db
      .select({ notificationKey: notificationReads.notificationKey })
      .from(notificationReads)
      .where(and(eq(notificationReads.userId, session.userId), gte(notificationReads.readAt, windowStart))),
    fetchDerivedItems(session, windowStart, 40),
  ]);

  const readKeys = new Set(readRows.map((r) => r.notificationKey));
  const withRead: StaffNotificationItem[] = derived.map((item) => ({
    ...item,
    isRead: new Date(item.createdAt).getTime() <= readBefore.getTime() || readKeys.has(item.key),
  }));

  const unreadItems = withRead.filter((i) => !i.isRead);
  const countsByCategory = {
    all: unreadItems.length,
    applicant: unreadItems.filter((i) => i.category === "applicant").length,
    job: unreadItems.filter((i) => i.category === "job").length,
    security: unreadItems.filter((i) => i.category === "security").length,
  };

  let filtered = withRead;
  if (options?.category && options.category !== "all") {
    filtered = filtered.filter((i) => i.category === options.category);
  }
  if (options?.unreadOnly) {
    filtered = filtered.filter((i) => !i.isRead);
  }

  const maxLimit = Math.min(100, Math.max(1, options?.limit ?? 60));

  return {
    items: filtered.slice(0, maxLimit),
    unreadCount: Math.min(100, unreadItems.length),
    countsByCategory,
    availableCategories: getAvailableCategories(session),
    readBefore: readBefore.toISOString(),
  };
}

export async function getUnreadNotificationCount(session: StaffSession): Promise<number> {
  const db = await getDb();
  const windowStart = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

  const [userRow] = await db
    .select({ notificationsReadBefore: users.notificationsReadBefore })
    .from(users)
    .where(eq(users.id, session.userId))
    .limit(1);
  const readBefore = userRow?.notificationsReadBefore ?? windowStart;
  const effectiveSince = readBefore > windowStart ? readBefore : windowStart;

  const [readRows, derived] = await Promise.all([
    db
      .select({ notificationKey: notificationReads.notificationKey })
      .from(notificationReads)
      .where(and(eq(notificationReads.userId, session.userId), gte(notificationReads.readAt, windowStart))),
    fetchDerivedItems(session, effectiveSince, 40),
  ]);

  const readKeys = new Set(readRows.map((r) => r.notificationKey));
  let unread = 0;
  for (const item of derived) {
    if (new Date(item.createdAt).getTime() > effectiveSince.getTime() && !readKeys.has(item.key)) {
      unread += 1;
      if (unread >= 100) break;
    }
  }
  return unread;
}

export async function markNotificationsRead(session: StaffSession, keys: string[]): Promise<number> {
  const validKeys = Array.from(
    new Set(keys.filter((k) => typeof k === "string" && NOTIFICATION_KEY_REGEX.test(k)))
  ).slice(0, 50);

  if (validKeys.length > 0) {
    const db = await getDb();
    const now = new Date();
    await db
      .insert(notificationReads)
      .values(
        validKeys.map((notificationKey) => ({
          userId: session.userId,
          notificationKey,
          readAt: now,
        }))
      )
      .onConflictDoNothing();
  }

  return getUnreadNotificationCount(session);
}

export async function markAllNotificationsRead(session: StaffSession): Promise<number> {
  const db = await getDb();
  await db
    .update(users)
    .set({ notificationsReadBefore: sql`NOW()` })
    .where(eq(users.id, session.userId));
  await db.delete(notificationReads).where(eq(notificationReads.userId, session.userId));
  return 0;
}
