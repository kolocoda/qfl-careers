import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb, rawQuery } from "@/db/client";
import { requisitionAssignments, searchHistory } from "@/db/schema";
import { getScopedRequisitionIds, type StaffSession } from "@/lib/auth";
import { getAdminCapabilities, type AdminCapabilities } from "@/lib/admin-capabilities";
import { newId } from "@/lib/crypto";

export type SearchGroupType =
  | "quick_menu"
  | "applicants"
  | "cvs"
  | "jobs"
  | "catalogue"
  | "pos_interest";

export interface SearchResultItem {
  id: string;
  type: SearchGroupType;
  title: string;
  subtitle: string;
  snippet?: string;
  href: string;
  badge?: string;
  badgeTone?: "default" | "open" | "warning" | "info" | "accent";
  meta?: Record<string, string | number | null>;
  score: number;
  timestamp: string | null;
}

export interface SearchGroup {
  type: SearchGroupType;
  label: string;
  total: number;
  items: SearchResultItem[];
}

export interface SearchResponsePayload {
  query: string;
  groups: SearchGroup[];
  counts: Record<SearchGroupType, number>;
  totalResults: number;
  nextCursor: number | null;
}

export interface QuickMenuCommand {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  keywords: string[];
  canView?: (caps: AdminCapabilities) => boolean;
}

const QUICK_MENU_COMMANDS: QuickMenuCommand[] = [
  {
    id: "cmd_overview",
    title: "Go to Overview",
    subtitle: "Recruitment dashboard KPIs & assigned requisitions",
    href: "/pro-admin",
    keywords: ["overview", "dashboard", "home", "kpi", "metrics"],
    canView: (c) => c.canViewOverview,
  },
  {
    id: "cmd_intelligence",
    title: "Open Intelligence",
    subtitle: "AI recruitment analyst, insights & on-the-fly report builder",
    href: "/pro-admin/intelligence",
    keywords: ["intelligence", "ai", "chat", "analyst", "sol", "terra", "insights", "ask"],
    canView: (c) => c.canUseIntelligence,
  },
  {
    id: "cmd_applications",
    title: "Go to Applications",
    subtitle: "Review applicants, scores, CVs and stage transitions",
    href: "/pro-admin/applications",
    keywords: ["applications", "applicants", "candidates", "inbox", "review", "cv"],
    canView: (c) => c.canViewApplications,
  },
  {
    id: "cmd_create_req",
    title: "Create job requisition",
    subtitle: "Open 64-profile catalogue to launch a new requisition or POS campaign",
    href: "/pro-admin/catalogue",
    keywords: ["create", "new", "job", "requisition", "opening", "draft", "catalogue", "profile"],
    canView: (c) => c.canEditCatalogue,
  },
  {
    id: "cmd_jobs",
    title: "Manage Jobs & Rubrics",
    subtitle: "Approvals, vacancy windows, screening questions and scoring rubrics",
    href: "/pro-admin/jobs",
    keywords: ["jobs", "rubrics", "postings", "publish", "questions", "openings"],
    canView: (c) => c.canViewJobs,
  },
  {
    id: "cmd_pos_interest",
    title: "Open POS Interest Queue",
    subtitle: "View proposed POS talent-pool registrations and send invitations",
    href: "/pro-admin/interest",
    keywords: ["pos", "interest", "fintech", "talent pool", "invite", "campaign"],
    canView: (c) => c.canViewPosInterest,
  },
  {
    id: "cmd_communications",
    title: "View Communications",
    subtitle: "Outbound candidate, referee and privacy email delivery log",
    href: "/pro-admin/communications",
    keywords: ["communications", "email", "messages", "mail", "outbox", "sent"],
    canView: (c) => c.canViewCommunications,
  },
  {
    id: "cmd_reports",
    title: "Open Reports",
    subtitle: "Hiring funnel, headcount filled, and saved operational reports",
    href: "/pro-admin/reports",
    keywords: ["reports", "funnel", "headcount", "analytics", "export", "charts"],
    canView: (c) => c.canViewReports,
  },
  {
    id: "cmd_audit",
    title: "View audit log & pipeline",
    subtitle: "Outbox worker queue, AI tool calls, and immutable security audit trail",
    href: "/pro-admin/pipeline",
    keywords: ["audit", "log", "pipeline", "outbox", "worker", "replay", "security"],
    canView: (c) => c.canViewPipeline,
  },
  {
    id: "cmd_aegis",
    title: "Open AEGIS Security",
    subtitle: "Threat events, blocked IPs, passkey verification, security scans & staff activity",
    href: "/pro-admin/aegis",
    keywords: ["aegis", "security", "threats", "blocked", "ip", "fraud", "scan", "stepup", "staff activity"],
    canView: (c) => c.canViewAegis,
  },
  {
    id: "cmd_notifications",
    title: "Open Notifications Center",
    subtitle: "Incoming applicants, failed pipeline jobs, and security alerts",
    href: "/pro-admin/notifications",
    keywords: ["notifications", "alerts", "bell", "inbox", "updates"],
    canView: () => true,
  },
  {
    id: "cmd_profile",
    title: "Open My Profile",
    subtitle: "Account info, passkey enrollment & active sessions",
    href: "/pro-admin/profile",
    keywords: ["profile", "account", "passkey", "mfa", "sessions", "me"],
    canView: () => true,
  },
  {
    id: "cmd_settings",
    title: "Open Settings & Privacy",
    subtitle: "Staff RBAC, AI models & pricing, quotas, and NDPA 2023 erasure",
    href: "/pro-admin/settings",
    keywords: ["settings", "privacy", "ndpa", "rbac", "staff", "models", "sol", "terra", "quotas"],
    canView: (c) => c.canViewSettings,
  },
];

function fuzzyScoreCommand(cmd: QuickMenuCommand, q: string): number {
  if (!q) return 50;
  const low = q.toLowerCase();
  const titleLow = cmd.title.toLowerCase();
  const subLow = cmd.subtitle.toLowerCase();
  if (titleLow === low) return 100;
  if (titleLow.startsWith(low)) return 90;
  if (titleLow.includes(low)) return 80;
  if (cmd.keywords.some((k) => k === low || k.startsWith(low))) return 75;
  if (subLow.includes(low) || cmd.keywords.some((k) => k.includes(low))) return 65;

  // Lightweight subsequence fuzzy match
  const tokens = low.split(/\s+/).filter(Boolean);
  const haystack = `${titleLow} ${subLow} ${cmd.keywords.join(" ")}`;
  if (tokens.length > 1 && tokens.every((t) => haystack.includes(t))) return 60;

  let ti = 0;
  for (let i = 0; i < titleLow.length && ti < low.length; i++) {
    if (titleLow[i] === low[ti]) ti++;
  }
  if (ti === low.length && low.length >= 2) return 45;
  return 0;
}

export function getPermittedQuickMenu(session: StaffSession, query: string, limit = 5): {
  total: number;
  items: SearchResultItem[];
} {
  const caps = getAdminCapabilities(session);
  const allowed = QUICK_MENU_COMMANDS.filter((cmd) => (cmd.canView ? cmd.canView(caps) : true));

  const scored = allowed
    .map((cmd) => ({ cmd, score: fuzzyScoreCommand(cmd, query.trim()) }))
    .filter((x) => (query.trim() ? x.score > 0 : true))
    .sort((a, b) => b.score - a.score);

  return {
    total: scored.length,
    items: scored.slice(0, limit).map(({ cmd, score }) => ({
      id: cmd.id,
      type: "quick_menu" as const,
      title: cmd.title,
      subtitle: cmd.subtitle,
      href: cmd.href,
      badge: "Command",
      badgeTone: "accent",
      score,
      timestamp: null,
    })),
  };
}

const APPLICANT_ORDER_ALLOWLIST: Record<"relevance" | "recency", string> = {
  relevance: "rank_score DESC, a.created_at DESC",
  recency: "a.created_at DESC",
};

const CV_ORDER_ALLOWLIST: Record<"relevance" | "recency", string> = {
  relevance: "rank_score DESC, d.created_at DESC",
  recency: "d.created_at DESC",
};

const JOB_ORDER_ALLOWLIST: Record<"relevance" | "recency", string> = {
  relevance: "rank_score DESC, r.updated_at DESC",
  recency: "r.updated_at DESC",
};

const CATALOGUE_ORDER_ALLOWLIST: Record<"relevance" | "recency", string> = {
  relevance: "rank_score DESC, rp.source_id ASC",
  recency: "rp.updated_at DESC, rp.source_id ASC",
};

function sanitizeQuery(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function escapeIlike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

function buildSnippet(text: string | null | undefined, query: string, maxLen = 190): string {
  if (!text) return "";
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const lower = clean.toLowerCase();
  let bestIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1) {
      bestIdx = idx;
      break;
    }
  }
  if (bestIdx === -1) {
    return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
  }
  const start = Math.max(0, bestIdx - 60);
  const end = Math.min(clean.length, start + maxLen);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

export async function getUserCvAllowedReqIds(session: StaffSession): Promise<string[] | null> {
  if (session.role === "admin" || (session.allRequisitionsAccess && session.canViewCv)) {
    return null; // null means all requisitions permitted for CV view
  }
  if (!session.canViewCv) return [];
  const db = await getDb();
  const rows = await db
    .select({
      requisitionId: requisitionAssignments.requisitionId,
      canViewCv: requisitionAssignments.canViewCv,
    })
    .from(requisitionAssignments)
    .where(eq(requisitionAssignments.userId, session.userId));
  return rows.filter((r) => r.canViewCv).map((r) => r.requisitionId);
}

export async function executeUniversalSearch(
  session: StaffSession,
  options: {
    q?: string;
    types?: SearchGroupType[];
    limitPerGroup?: number;
    cursor?: number;
    sort?: "relevance" | "recency";
    status?: string;
    department?: string;
    from?: string;
    to?: string;
  }
): Promise<SearchResponsePayload> {
  const query = sanitizeQuery(options.q || "");
  const sort = options.sort === "recency" ? "recency" : "relevance";
  const limitPerGroup = Math.min(50, Math.max(1, options.limitPerGroup ?? 5));
  const offset = Math.max(0, options.cursor ?? 0);
  const requestedTypes = new Set<SearchGroupType>(
    options.types && options.types.length > 0
      ? options.types
      : ["quick_menu", "applicants", "cvs", "jobs", "catalogue", "pos_interest"]
  );

  const counts: Record<SearchGroupType, number> = {
    quick_menu: 0,
    applicants: 0,
    cvs: 0,
    jobs: 0,
    catalogue: 0,
    pos_interest: 0,
  };

  // Empty query returns Quick Menu suggestions only (fast path for dropdown open)
  if (!query) {
    const qm = getPermittedQuickMenu(session, "", limitPerGroup);
    counts.quick_menu = qm.total;
    return {
      query: "",
      groups: qm.items.length > 0 ? [{ type: "quick_menu", label: "Quick Menu", total: qm.total, items: qm.items }] : [],
      counts,
      totalResults: qm.total,
      nextCursor: null,
    };
  }

  const likePattern = `%${escapeIlike(query)}%`;
  const scopedReqIds = await getScopedRequisitionIds(session);
  const cvAllowedReqIds = await getUserCvAllowedReqIds(session);
  const canAccessPosInterest = session.allRequisitionsAccess;

  const statusFilter = options.status?.trim() || null;
  const deptFilter = options.department?.trim() || null;
  const fromDate = options.from && !Number.isNaN(Date.parse(options.from)) ? new Date(options.from).toISOString() : null;
  const toDate = options.to && !Number.isNaN(Date.parse(options.to)) ? new Date(options.to).toISOString() : null;

  const groups: SearchGroup[] = [];

  // 1. Quick Menu (fuzzy commands)
  if (requestedTypes.has("quick_menu") && offset === 0) {
    const qm = getPermittedQuickMenu(session, query, limitPerGroup);
    counts.quick_menu = qm.total;
    if (qm.items.length > 0) {
      groups.push({ type: "quick_menu", label: "Quick Menu", total: qm.total, items: qm.items });
    }
  }

  // 2. Applicants (scoped strictly to user's assigned requisitions)
  if (requestedTypes.has("applicants")) {
    if (scopedReqIds !== null && scopedReqIds.length === 0) {
      counts.applicants = 0;
    } else {
      const params: unknown[] = [query, likePattern];
      const whereParts: string[] = [
        `a.deleted_at IS NULL`,
        `a.intake_type = 'application'`,
        `(
          to_tsvector('english',
            COALESCE(a.receipt_ref, '') || ' ' ||
            COALESCE(a.contact_snapshot->>'fullName', '') || ' ' ||
            COALESCE(a.contact_snapshot->>'email', '') || ' ' ||
            COALESCE(a.contact_snapshot->>'phone', '') || ' ' ||
            COALESCE(a.contact_snapshot->>'city', '') || ' ' ||
            COALESCE(a.short_note, '')
          ) @@ websearch_to_tsquery('english', $1)
          OR COALESCE(a.contact_snapshot->>'fullName', '') ILIKE $2 ESCAPE '\\'
          OR COALESCE(a.contact_snapshot->>'email', '') ILIKE $2 ESCAPE '\\'
          OR COALESCE(a.contact_snapshot->>'phone', '') ILIKE $2 ESCAPE '\\'
          OR a.receipt_ref ILIKE $2 ESCAPE '\\'
          OR COALESCE(pv.public_content->>'title', '') ILIKE $2 ESCAPE '\\'
        )`,
      ];

      if (scopedReqIds !== null) {
        params.push(scopedReqIds);
        whereParts.push(`a.requisition_id = ANY($${params.length}::text[])`);
      }
      if (statusFilter) {
        params.push(statusFilter);
        whereParts.push(`a.stage = $${params.length}`);
      }
      if (deptFilter) {
        params.push(deptFilter);
        whereParts.push(`COALESCE(r.department, pv.public_content->>'department', '') = $${params.length}`);
      }
      if (fromDate) {
        params.push(fromDate);
        whereParts.push(`a.created_at >= $${params.length}::timestamptz`);
      }
      if (toDate) {
        params.push(toDate);
        whereParts.push(`a.created_at <= $${params.length}::timestamptz`);
      }

      const orderSql = APPLICANT_ORDER_ALLOWLIST[sort] ?? APPLICANT_ORDER_ALLOWLIST.relevance;

      const countRows = await rawQuery<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM applications a
         INNER JOIN posting_versions pv ON pv.id = a.posting_version_id
         LEFT JOIN requisitions r ON r.id = a.requisition_id
         WHERE ${whereParts.join(" AND ")}`,
        params
      );
      const total = Number(countRows[0]?.total ?? 0);
      counts.applicants = total;

      if (total > 0) {
        const listParams = [...params, limitPerGroup, offset];
        const rows = await rawQuery<{
          id: string;
          receipt_ref: string;
          full_name: string;
          email: string;
          phone: string;
          stage: string;
          effective_score: number | null;
          job_title: string;
          department: string;
          created_at: string;
          rank_score: number;
        }>(
          `SELECT
             a.id,
             a.receipt_ref,
             COALESCE(a.contact_snapshot->>'fullName', '') AS full_name,
             COALESCE(a.contact_snapshot->>'email', '') AS email,
             COALESCE(a.contact_snapshot->>'phone', '') AS phone,
             a.stage,
             a.effective_score,
             COALESCE(pv.public_content->>'title', '') AS job_title,
             COALESCE(r.department, pv.public_content->>'department', '') AS department,
             a.created_at::text AS created_at,
             ts_rank(
               to_tsvector('english',
                 COALESCE(a.receipt_ref, '') || ' ' ||
                 COALESCE(a.contact_snapshot->>'fullName', '') || ' ' ||
                 COALESCE(a.contact_snapshot->>'email', '') || ' ' ||
                 COALESCE(a.short_note, '')
               ),
               websearch_to_tsquery('english', $1)
             ) + CASE WHEN COALESCE(a.contact_snapshot->>'fullName', '') ILIKE $2 ESCAPE '\\' THEN 1.0 ELSE 0.2 END AS rank_score
           FROM applications a
           INNER JOIN posting_versions pv ON pv.id = a.posting_version_id
           LEFT JOIN requisitions r ON r.id = a.requisition_id
           WHERE ${whereParts.join(" AND ")}
           ORDER BY ${orderSql}
           LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
          listParams
        );

        groups.push({
          type: "applicants",
          label: "Applicants",
          total,
          items: rows.map((r) => ({
            id: r.id,
            type: "applicants",
            title: r.full_name || r.receipt_ref,
            subtitle: `${r.job_title} · ${r.email}${r.phone ? ` · ${r.phone}` : ""}`,
            href: `/pro-admin/applications/${r.id}`,
            badge: r.stage,
            badgeTone: r.stage === "hired" || r.stage === "shortlisted" ? "open" : "default",
            meta: {
              receiptRef: r.receipt_ref,
              department: r.department,
              score: r.effective_score,
            },
            score: Number(r.rank_score || 0),
            timestamp: r.created_at,
          })),
        });
      }
    }
  }

  // 3. CVs (full-text search on extracted CV text — enforces BOTH requisition scope AND CV view permission!)
  if (requestedTypes.has("cvs")) {
    const cvBlocked =
      (scopedReqIds !== null && scopedReqIds.length === 0) ||
      (cvAllowedReqIds !== null && cvAllowedReqIds.length === 0);

    if (cvBlocked) {
      counts.cvs = 0;
    } else {
      const effectiveReqIds =
        scopedReqIds === null
          ? cvAllowedReqIds
          : cvAllowedReqIds === null
          ? scopedReqIds
          : scopedReqIds.filter((id) => cvAllowedReqIds.includes(id));

      if (effectiveReqIds !== null && effectiveReqIds.length === 0) {
        counts.cvs = 0;
      } else {
        const params: unknown[] = [query, likePattern];
        const whereParts: string[] = [
          `d.deleted_at IS NULL`,
          `d.scan_status = 'clean'`,
          `a.deleted_at IS NULL`,
          `(
            to_tsvector('english', COALESCE(d.extracted_text, '') || ' ' || COALESCE(d.original_filename, ''))
              @@ websearch_to_tsquery('english', $1)
            OR COALESCE(d.extracted_text, '') ILIKE $2 ESCAPE '\\'
            OR d.original_filename ILIKE $2 ESCAPE '\\'
          )`,
        ];

        if (effectiveReqIds !== null) {
          params.push(effectiveReqIds);
          whereParts.push(`a.requisition_id = ANY($${params.length}::text[])`);
        }
        if (statusFilter) {
          params.push(statusFilter);
          whereParts.push(`a.stage = $${params.length}`);
        }
        if (deptFilter) {
          params.push(deptFilter);
          whereParts.push(`COALESCE(r.department, pv.public_content->>'department', '') = $${params.length}`);
        }
        if (fromDate) {
          params.push(fromDate);
          whereParts.push(`d.created_at >= $${params.length}::timestamptz`);
        }
        if (toDate) {
          params.push(toDate);
          whereParts.push(`d.created_at <= $${params.length}::timestamptz`);
        }

        const countRows = await rawQuery<{ total: string }>(
          `SELECT COUNT(*)::text AS total
           FROM documents d
           INNER JOIN applications a ON a.id = d.application_id
           INNER JOIN posting_versions pv ON pv.id = a.posting_version_id
           LEFT JOIN requisitions r ON r.id = a.requisition_id
           WHERE ${whereParts.join(" AND ")}`,
          params
        );
        const total = Number(countRows[0]?.total ?? 0);
        counts.cvs = total;

        if (total > 0) {
          const orderSql = CV_ORDER_ALLOWLIST[sort] ?? CV_ORDER_ALLOWLIST.relevance;
          const listParams = [...params, limitPerGroup, offset];
          const rows = await rawQuery<{
            doc_id: string;
            application_id: string;
            original_filename: string;
            extracted_text: string | null;
            full_name: string;
            job_title: string;
            stage: string;
            created_at: string;
            rank_score: number;
          }>(
            `SELECT
               d.id AS doc_id,
               a.id AS application_id,
               d.original_filename,
               d.extracted_text,
               COALESCE(a.contact_snapshot->>'fullName', '') AS full_name,
               COALESCE(pv.public_content->>'title', '') AS job_title,
               a.stage,
               d.created_at::text AS created_at,
               ts_rank(
                 to_tsvector('english', COALESCE(d.extracted_text, '') || ' ' || COALESCE(d.original_filename, '')),
                 websearch_to_tsquery('english', $1)
               ) + 0.1 AS rank_score
             FROM documents d
             INNER JOIN applications a ON a.id = d.application_id
             INNER JOIN posting_versions pv ON pv.id = a.posting_version_id
             LEFT JOIN requisitions r ON r.id = a.requisition_id
             WHERE ${whereParts.join(" AND ")}
             ORDER BY ${orderSql}
             LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
            listParams
          );

          groups.push({
            type: "cvs",
            label: "CVs",
            total,
            items: rows.map((r) => ({
              id: r.doc_id,
              type: "cvs",
              title: `${r.full_name} — ${r.original_filename}`,
              subtitle: r.job_title,
              snippet: buildSnippet(r.extracted_text, query),
              href: `/pro-admin/applications/${r.application_id}`,
              badge: r.stage,
              badgeTone: "info",
              meta: { filename: r.original_filename, applicationId: r.application_id },
              score: Number(r.rank_score || 0),
              timestamp: r.created_at,
            })),
          });
        }
      }
    }
  }

  // 4. Job Openings / Requisitions (scoped strictly to user's assigned requisitions)
  if (requestedTypes.has("jobs")) {
    if (scopedReqIds !== null && scopedReqIds.length === 0) {
      counts.jobs = 0;
    } else {
      const params: unknown[] = [query, likePattern];
      const whereParts: string[] = [
        `(
          to_tsvector('english',
            COALESCE(r.reference, '') || ' ' ||
            COALESCE(r.title, '') || ' ' ||
            COALESCE(r.department, '') || ' ' ||
            COALESCE(r.product_line, '')
          ) @@ websearch_to_tsquery('english', $1)
          OR r.reference ILIKE $2 ESCAPE '\\'
          OR r.title ILIKE $2 ESCAPE '\\'
          OR r.department ILIKE $2 ESCAPE '\\'
          OR r.product_line ILIKE $2 ESCAPE '\\'
        )`,
      ];
      if (scopedReqIds !== null) {
        params.push(scopedReqIds);
        whereParts.push(`r.id = ANY($${params.length}::text[])`);
      }
      if (statusFilter) {
        params.push(statusFilter);
        whereParts.push(`r.status = $${params.length}`);
      }
      if (deptFilter) {
        params.push(deptFilter);
        whereParts.push(`r.department = $${params.length}`);
      }
      if (fromDate) {
        params.push(fromDate);
        whereParts.push(`r.created_at >= $${params.length}::timestamptz`);
      }
      if (toDate) {
        params.push(toDate);
        whereParts.push(`r.created_at <= $${params.length}::timestamptz`);
      }

      const countRows = await rawQuery<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM requisitions r WHERE ${whereParts.join(" AND ")}`,
        params
      );
      const total = Number(countRows[0]?.total ?? 0);
      counts.jobs = total;

      if (total > 0) {
        const orderSql = JOB_ORDER_ALLOWLIST[sort] ?? JOB_ORDER_ALLOWLIST.relevance;
        const listParams = [...params, limitPerGroup, offset];
        const rows = await rawQuery<{
          id: string;
          reference: string;
          title: string;
          department: string;
          product_line: string;
          status: string;
          headcount_filled: number;
          headcount_target: number;
          updated_at: string;
          rank_score: number;
        }>(
          `SELECT
             r.id, r.reference, r.title, r.department, r.product_line,
             r.status, r.headcount_filled, r.headcount_target,
             r.updated_at::text AS updated_at,
             ts_rank(
               to_tsvector('english',
                 COALESCE(r.reference, '') || ' ' || COALESCE(r.title, '') || ' ' || COALESCE(r.department, '')
               ),
               websearch_to_tsquery('english', $1)
             ) + CASE WHEN r.reference ILIKE $2 ESCAPE '\\' OR r.title ILIKE $2 ESCAPE '\\' THEN 1.0 ELSE 0.2 END AS rank_score
           FROM requisitions r
           WHERE ${whereParts.join(" AND ")}
           ORDER BY ${orderSql}
           LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
          listParams
        );

        groups.push({
          type: "jobs",
          label: "Job Openings / Requisitions",
          total,
          items: rows.map((r) => ({
            id: r.id,
            type: "jobs",
            title: r.title,
            subtitle: `${r.reference} · ${r.department} · ${r.headcount_filled}/${r.headcount_target} filled`,
            href: `/pro-admin/jobs?req=${encodeURIComponent(r.reference)}`,
            badge: r.status,
            badgeTone: r.status === "open" ? "open" : "default",
            meta: {
              reference: r.reference,
              department: r.department,
              headcount: `${r.headcount_filled}/${r.headcount_target}`,
            },
            score: Number(r.rank_score || 0),
            timestamp: r.updated_at,
          })),
        });
      }
    }
  }

  // 5. Catalogue Profiles (64-profile role library — non-PII organisational reference)
  if (requestedTypes.has("catalogue")) {
    const params: unknown[] = [query, likePattern];
    const whereParts: string[] = [
      `(
        to_tsvector('english',
          COALESCE(rp.source_id, '') || ' ' ||
          COALESCE(rp.title, '') || ' ' ||
          COALESCE(rp.department, '') || ' ' ||
          COALESCE(rp.product_line, '') || ' ' ||
          COALESCE(rp.batch_label, '')
        ) @@ websearch_to_tsquery('english', $1)
        OR rp.source_id ILIKE $2 ESCAPE '\\'
        OR rp.title ILIKE $2 ESCAPE '\\'
        OR rp.department ILIKE $2 ESCAPE '\\'
        OR rp.product_line ILIKE $2 ESCAPE '\\'
      )`,
    ];
    if (deptFilter) {
      params.push(deptFilter);
      whereParts.push(`rp.department = $${params.length}`);
    }
    if (statusFilter) {
      params.push(statusFilter);
      whereParts.push(`rp.classification = $${params.length}`);
    }

    const countRows = await rawQuery<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM role_profiles rp WHERE ${whereParts.join(" AND ")}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    counts.catalogue = total;

    if (total > 0) {
      const orderSql = CATALOGUE_ORDER_ALLOWLIST[sort] ?? CATALOGUE_ORDER_ALLOWLIST.relevance;
      const listParams = [...params, limitPerGroup, offset];
      const rows = await rawQuery<{
        id: string;
        source_id: string;
        title: string;
        department: string;
        product_line: string;
        classification: string;
        batch: number;
        updated_at: string;
        rank_score: number;
      }>(
        `SELECT
           rp.id, rp.source_id, rp.title, rp.department, rp.product_line,
           rp.classification, rp.batch, rp.updated_at::text AS updated_at,
           ts_rank(
             to_tsvector('english', COALESCE(rp.source_id, '') || ' ' || COALESCE(rp.title, '') || ' ' || COALESCE(rp.department, '')),
             websearch_to_tsquery('english', $1)
           ) + CASE WHEN rp.source_id ILIKE $2 ESCAPE '\\' OR rp.title ILIKE $2 ESCAPE '\\' THEN 1.0 ELSE 0.2 END AS rank_score
         FROM role_profiles rp
         WHERE ${whereParts.join(" AND ")}
         ORDER BY ${orderSql}
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      );

      groups.push({
        type: "catalogue",
        label: "Catalogue Profiles",
        total,
        items: rows.map((r) => ({
          id: r.id,
          type: "catalogue",
          title: `${r.source_id} — ${r.title}`,
          subtitle: `${r.department} · ${r.product_line} · Batch ${r.batch}`,
          href: `/pro-admin/catalogue?q=${encodeURIComponent(r.source_id)}`,
          badge: r.classification.replace("_", " "),
          badgeTone: r.classification === "pos_interest" ? "info" : "default",
          meta: { sourceId: r.source_id, department: r.department, batch: r.batch },
          score: Number(r.rank_score || 0),
          timestamp: r.updated_at,
        })),
      });
    }
  }

  // 6. POS Interest (campaigns + interest entries — ONLY for staff with allRequisitionsAccess, matching A10)
  if (requestedTypes.has("pos_interest")) {
    if (!canAccessPosInterest) {
      counts.pos_interest = 0;
    } else {
      const params: unknown[] = [likePattern];
      const entryWhere: string[] = [
        `a.deleted_at IS NULL`,
        `a.intake_type = 'interest'`,
        `(
          COALESCE(a.contact_snapshot->>'fullName', '') ILIKE $1 ESCAPE '\\'
          OR COALESCE(a.contact_snapshot->>'email', '') ILIKE $1 ESCAPE '\\'
          OR a.receipt_ref ILIKE $1 ESCAPE '\\'
          OR COALESCE(pv.public_content->>'title', '') ILIKE $1 ESCAPE '\\'
          OR COALESCE(a.short_note, '') ILIKE $1 ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM documents d
            WHERE d.application_id = a.id AND d.deleted_at IS NULL AND d.scan_status = 'clean'
              AND COALESCE(d.extracted_text, '') ILIKE $1 ESCAPE '\\'
          )
        )`,
      ];
      if (fromDate) {
        params.push(fromDate);
        entryWhere.push(`a.created_at >= $${params.length}::timestamptz`);
      }
      if (toDate) {
        params.push(toDate);
        entryWhere.push(`a.created_at <= $${params.length}::timestamptz`);
      }

      const [entryRows, campaignRows] = await Promise.all([
        rawQuery<{
          id: string;
          receipt_ref: string;
          full_name: string;
          email: string;
          posting_title: string;
          stage: string;
          created_at: string;
        }>(
          `SELECT
             a.id, a.receipt_ref,
             COALESCE(a.contact_snapshot->>'fullName', '') AS full_name,
             COALESCE(a.contact_snapshot->>'email', '') AS email,
             COALESCE(pv.public_content->>'title', '') AS posting_title,
             a.stage,
             a.created_at::text AS created_at
           FROM applications a
           INNER JOIN posting_versions pv ON pv.id = a.posting_version_id
           WHERE ${entryWhere.join(" AND ")}
           ORDER BY a.created_at DESC
           LIMIT 50`,
          params
        ),
        rawQuery<{
          id: string;
          slug: string;
          state: string;
          title: string;
          department: string;
          updated_at: string;
        }>(
          `SELECT
             p.id, p.slug, p.state,
             COALESCE(pv.public_content->>'title', '') AS title,
             COALESCE(pv.public_content->>'department', '') AS department,
             p.updated_at::text AS updated_at
           FROM postings p
           INNER JOIN posting_versions pv ON pv.id = p.current_version_id
           WHERE p.intake_type = 'interest'
             AND (
               COALESCE(pv.public_content->>'title', '') ILIKE $1 ESCAPE '\\'
               OR COALESCE(pv.public_content->>'department', '') ILIKE $1 ESCAPE '\\'
               OR p.slug ILIKE $1 ESCAPE '\\'
             )
           ORDER BY p.updated_at DESC
           LIMIT 25`,
          [likePattern]
        ),
      ]);

      const combined: SearchResultItem[] = [
        ...campaignRows.map((c) => ({
          id: c.id,
          type: "pos_interest" as const,
          title: c.title,
          subtitle: `POS Interest Campaign · ${c.department}`,
          href: `/pro-admin/interest`,
          badge: c.state,
          badgeTone: (c.state === "open" ? "info" : "default") as SearchResultItem["badgeTone"],
          meta: { kind: "campaign", slug: c.slug },
          score: 0.9,
          timestamp: c.updated_at,
        })),
        ...entryRows.map((e) => ({
          id: e.id,
          type: "pos_interest" as const,
          title: e.full_name || e.receipt_ref,
          subtitle: `POS Registrant · ${e.posting_title} · ${e.email}`,
          href: `/pro-admin/applications/${e.id}`,
          badge: "Interest",
          badgeTone: "info" as const,
          meta: { kind: "registrant", receiptRef: e.receipt_ref },
          score: 0.85,
          timestamp: e.created_at,
        })),
      ];

      counts.pos_interest = combined.length;
      const sliced = combined.slice(offset, offset + limitPerGroup);
      if (sliced.length > 0) {
        groups.push({
          type: "pos_interest",
          label: "POS Interest",
          total: combined.length,
          items: sliced,
        });
      }
    }
  }

  const totalResults =
    counts.quick_menu +
    counts.applicants +
    counts.cvs +
    counts.jobs +
    counts.catalogue +
    counts.pos_interest;

  const hasMore = groups.some((g) => g.type !== "quick_menu" && offset + g.items.length < g.total);

  return {
    query,
    groups,
    counts,
    totalResults,
    nextCursor: hasMore ? offset + limitPerGroup : null,
  };
}

// ---------------------------------------------------------------------------
// Per-user Recent Search History (last 10 queries — never written to stdout logs)
// ---------------------------------------------------------------------------

export async function listRecentSearches(userId: string) {
  const db = await getDb();
  return db
    .select({
      id: searchHistory.id,
      query: searchHistory.query,
      filters: searchHistory.filtersJson,
      createdAt: searchHistory.createdAt,
    })
    .from(searchHistory)
    .where(eq(searchHistory.userId, userId))
    .orderBy(desc(searchHistory.createdAt))
    .limit(10);
}

export async function saveRecentSearch(
  userId: string,
  rawQueryText: string,
  filters: Record<string, string> = {}
) {
  const query = sanitizeQuery(rawQueryText);
  if (query.length < 2) return;
  const db = await getDb();

  // Deduplicate existing identical query for this user
  await db
    .delete(searchHistory)
    .where(and(eq(searchHistory.userId, userId), eq(searchHistory.query, query)));

  await db.insert(searchHistory).values({
    id: newId("srch"),
    userId,
    query,
    filtersJson: filters,
  });

  // Trim beyond latest 10 entries
  const existing = await db
    .select({ id: searchHistory.id })
    .from(searchHistory)
    .where(eq(searchHistory.userId, userId))
    .orderBy(desc(searchHistory.createdAt));

  if (existing.length > 10) {
    const staleIds = existing.slice(10).map((r) => r.id);
    await db.delete(searchHistory).where(inArray(searchHistory.id, staleIds));
  }
}

export async function deleteRecentSearch(userId: string, id?: string) {
  const db = await getDb();
  if (id) {
    await db
      .delete(searchHistory)
      .where(and(eq(searchHistory.userId, userId), eq(searchHistory.id, id)));
  } else {
    await db.delete(searchHistory).where(eq(searchHistory.userId, userId));
  }
}
