import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, rawQuery } from "@/db/client";
import {
  aiReports,
  aiToolCalls,
  applications,
  auditLog,
  emailMessages,
  evaluations,
  postings,
  postingVersions,
  requisitions,
  roleProfiles,
  type ReportSection,
  type ReportSpec,
} from "@/db/schema";
import { getScopedRequisitionIds, type StaffSession } from "@/lib/auth";
import { newId } from "@/lib/crypto";
import { getAiPrivacyAndRetentionSettings } from "./ai-models-service";
import { getUserCvAllowedReqIds } from "./search-service";

export interface ToolExecutionContext {
  session: StaffSession;
  conversationId?: string | null;
  messageId?: string | null;
}

export interface ToolExecutionResult {
  toolName: string;
  arguments: Record<string, unknown>;
  rowCount: number;
  durationMs: number;
  status: "ok" | "error" | "denied";
  data: unknown;
  attachedReportId?: string;
  summary: string;
}

// ---------------------------------------------------------------------------
// Zod Argument Schemas (strict parameter validation on every read-only tool)
// ---------------------------------------------------------------------------

export const toolSchemas = {
  search_applicants: z.object({
    q: z.string().max(120).optional(),
    stage: z.enum(["new", "shortlisted", "interview", "offer", "hired", "rejected", "declined", "withdrawn"]).optional(),
    requisitionRef: z.string().max(80).optional(),
    department: z.string().max(100).optional(),
    minScore: z.number().min(0).max(100).optional(),
    limit: z.number().int().min(1).max(25).default(15),
  }),
  get_application_stats: z.object({
    department: z.string().max(100).optional(),
    days: z.number().int().min(1).max(365).optional(),
  }),
  get_pipeline_funnel: z.object({
    requisitionRef: z.string().max(80).optional(),
    department: z.string().max(100).optional(),
  }),
  list_requisitions: z.object({
    status: z.enum(["draft", "open", "paused", "closed", "filled"]).optional(),
    department: z.string().max(100).optional(),
    onlyWithZeroApplications: z.boolean().optional(),
    limit: z.number().int().min(1).max(50).default(25),
  }),
  get_requisition_detail: z.object({
    referenceOrId: z.string().min(2).max(100),
  }),
  search_cvs: z.object({
    q: z.string().min(2).max(120),
    limit: z.number().int().min(1).max(15).default(8),
  }),
  get_catalogue_stats: z.object({
    classification: z.enum(["employment", "expatriate", "pos_interest", "contracted_service"]).optional(),
    batch: z.number().int().min(1).max(7).optional(),
  }),
  get_pos_interest_stats: z.object({}),
  get_communications_stats: z.object({
    days: z.number().int().min(1).max(365).optional(),
  }),
  get_audit_events: z.object({
    actionPrefix: z.string().max(60).optional(),
    limit: z.number().int().min(1).max(30).default(15),
  }),
  create_report: z.object({
    title: z.string().min(3).max(140),
    summary: z.string().min(5).max(500).optional(),
    reportType: z
      .enum([
        "applications_by_department",
        "pipeline_funnel",
        "requisition_headcount",
        "pos_interest_overview",
        "ai_screening_summary",
        "communications_health",
      ])
      .default("applications_by_department"),
    chartType: z.enum(["bar", "line", "pie"]).default("bar"),
    department: z.string().max(100).optional(),
    cycle: z.string().max(40).optional(),
  }),
} as const;

export type AllowedToolName = keyof typeof toolSchemas;

export const OPENAI_TOOL_DEFINITIONS = [
  {
    type: "function" as const,
    function: {
      name: "search_applicants",
      description: "Search employment applications scoped to the current staff member's assigned requisitions.",
      parameters: {
        type: "object",
        properties: {
          q: { type: "string", description: "Optional keyword matching candidate name, receipt ref, or role title." },
          stage: {
            type: "string",
            enum: ["new", "shortlisted", "interview", "offer", "hired", "rejected", "declined", "withdrawn"],
          },
          requisitionRef: { type: "string" },
          department: { type: "string" },
          minScore: { type: "number" },
          limit: { type: "integer", minimum: 1, maximum: 25 },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_application_stats",
      description: "Get summary statistics for employment applications (counts, review status, AI tier distribution, averages).",
      parameters: {
        type: "object",
        properties: {
          department: { type: "string" },
          days: { type: "integer", minimum: 1, maximum: 365 },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_pipeline_funnel",
      description: "Get applicant counts and stage-to-stage drop-off across the recruitment funnel.",
      parameters: {
        type: "object",
        properties: {
          requisitionRef: { type: "string" },
          department: { type: "string" },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_requisitions",
      description: "List job requisitions within the user's scope, including headcount filled vs target and application counts.",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["draft", "open", "paused", "closed", "filled"] },
          department: { type: "string" },
          onlyWithZeroApplications: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: 50 },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_requisition_detail",
      description: "Get detailed headcount, approval gates, and stage breakdown for a specific requisition reference or ID.",
      parameters: {
        type: "object",
        required: ["referenceOrId"],
        properties: {
          referenceOrId: { type: "string" },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "search_cvs",
      description: "Full-text search across clean parsed CV documents within the user's permitted requisitions and CV access rights.",
      parameters: {
        type: "object",
        required: ["q"],
        properties: {
          q: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 15 },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_catalogue_stats",
      description: "Get statistics on the 64-profile QFL role catalogue by classification, batch, and department.",
      parameters: {
        type: "object",
        properties: {
          classification: {
            type: "string",
            enum: ["employment", "expatriate", "pos_interest", "contracted_service"],
          },
          batch: { type: "integer", minimum: 1, maximum: 7 },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_pos_interest_stats",
      description: "Get statistics on proposed POS interest campaigns and talent-pool registrants (separate from employment roles).",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_communications_stats",
      description: "Get outbound recruitment email delivery counts (sent, delivered, bounced, failed, suppressed).",
      parameters: {
        type: "object",
        properties: {
          days: { type: "integer", minimum: 1, maximum: 365 },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_audit_events",
      description: "Inspect recent platform security and recruitment audit log events (Admin/Recruiter only).",
      parameters: {
        type: "object",
        properties: {
          actionPrefix: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 30 },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "create_report",
      description:
        "Generate and save a structured, exportable recruitment report with KPI cards, a table, and a chart backed by live scoped data.",
      parameters: {
        type: "object",
        required: ["title", "reportType"],
        properties: {
          title: { type: "string" },
          summary: { type: "string" },
          reportType: {
            type: "string",
            enum: [
              "applications_by_department",
              "pipeline_funnel",
              "requisition_headcount",
              "pos_interest_overview",
              "ai_screening_summary",
              "communications_health",
            ],
          },
          chartType: { type: "string", enum: ["bar", "line", "pie"] },
          department: { type: "string" },
          cycle: { type: "string" },
        },
      },
    },
  },
];

function wrapUntrusted(text: string): string {
  return `[UNTRUSTED_CANDIDATE_TEXT_START]${text.slice(0, 260)}[UNTRUSTED_CANDIDATE_TEXT_END]`;
}

export async function buildLiveReportSpec(
  session: StaffSession,
  params: z.infer<typeof toolSchemas.create_report>
): Promise<{ spec: ReportSpec; snapshot: Record<string, unknown>; rowCount: number }> {
  const db = await getDb();
  const scopedReqIds = await getScopedRequisitionIds(session);
  const [allReqs, allApps, allEvals, allMails] = await Promise.all([
    db.select().from(requisitions),
    db.select().from(applications).where(isNull(applications.deletedAt)),
    db.select().from(evaluations),
    db.select().from(emailMessages),
  ]);

  let reqs = scopedReqIds === null ? allReqs : allReqs.filter((r) => scopedReqIds.includes(r.id));
  if (params.department) {
    reqs = reqs.filter((r) => r.department.toLowerCase().includes(params.department!.toLowerCase()));
  }
  if (params.cycle) {
    reqs = reqs.filter((r) => r.cycle.toLowerCase().includes(params.cycle!.toLowerCase()));
  }
  const reqIdSet = new Set(reqs.map((r) => r.id));

  const scopedApps =
    scopedReqIds === null
      ? allApps
      : allApps.filter((a) => Boolean(a.requisitionId && scopedReqIds.includes(a.requisitionId)));
  const jobApps = scopedApps.filter(
    (a) => a.intakeType === "application" && (!params.department && !params.cycle ? true : Boolean(a.requisitionId && reqIdSet.has(a.requisitionId)))
  );
  const interests = session.allRequisitionsAccess
    ? allApps.filter((a) => a.intakeType === "interest")
    : [];

  const dataAsOf = new Date().toISOString();
  const sections: ReportSection[] = [];
  let rowCount = 0;

  if (params.reportType === "applications_by_department") {
    const reqById = new Map(allReqs.map((r) => [r.id, r]));
    const deptMap = new Map<string, { apps: number; shortlisted: number; hired: number; reqs: number }>();
    for (const r of reqs) {
      const cur = deptMap.get(r.department) || { apps: 0, shortlisted: 0, hired: 0, reqs: 0 };
      cur.reqs += 1;
      deptMap.set(r.department, cur);
    }
    for (const a of jobApps) {
      const dept = (a.requisitionId && reqById.get(a.requisitionId)?.department) || "Unassigned";
      const cur = deptMap.get(dept) || { apps: 0, shortlisted: 0, hired: 0, reqs: 0 };
      cur.apps += 1;
      if (["shortlisted", "interview", "offer", "hired"].includes(a.stage)) cur.shortlisted += 1;
      if (a.stage === "hired") cur.hired += 1;
      deptMap.set(dept, cur);
    }

    const entries = Array.from(deptMap.entries()).sort((a, b) => b[1].apps - a[1].apps);
    rowCount = entries.length;

    sections.push({
      type: "kpis",
      title: "Key Figures",
      kpis: [
        { label: "Total Applications", value: jobApps.length },
        { label: "Departments Covered", value: entries.length },
        { label: "Active Requisitions", value: reqs.filter((r) => r.status === "open").length },
        { label: "Total Hired", value: jobApps.filter((a) => a.stage === "hired").length },
      ],
    });
    sections.push({
      type: "chart",
      title: "Applications by Department",
      chartType: params.chartType,
      series: entries.map(([dept, stats]) => ({ label: dept, value: stats.apps })),
      valueUnit: "applications",
    });
    sections.push({
      type: "table",
      title: "Department Breakdown",
      columns: ["Department", "Requisitions", "Applications", "Progressed", "Hired"],
      rows: entries.map(([dept, s]) => [dept, s.reqs, s.apps, s.shortlisted, s.hired]),
    });
  } else if (params.reportType === "pipeline_funnel") {
    const stages = ["new", "shortlisted", "interview", "offer", "hired", "rejected", "declined", "withdrawn"];
    const counts = stages.map((st) => ({
      stage: st,
      count: jobApps.filter((a) => a.stage === st).length,
    }));
    rowCount = counts.length;
    sections.push({
      type: "kpis",
      title: "Funnel Overview",
      kpis: [
        { label: "Total Intake", value: jobApps.length },
        { label: "Awaiting First Review", value: jobApps.filter((a) => a.stage === "new" && !a.firstReviewedAt).length },
        { label: "In Active Stages", value: jobApps.filter((a) => ["shortlisted", "interview", "offer"].includes(a.stage)).length },
        { label: "Hired", value: jobApps.filter((a) => a.stage === "hired").length },
      ],
    });
    sections.push({
      type: "chart",
      title: "Candidates by Pipeline Stage",
      chartType: params.chartType,
      series: counts.map((c) => ({ label: c.stage, value: c.count })),
      valueUnit: "candidates",
    });
    sections.push({
      type: "table",
      title: "Stage Distribution",
      columns: ["Stage", "Candidates", "Share of Total"],
      rows: counts.map((c) => [
        c.stage,
        c.count,
        jobApps.length > 0 ? `${Math.round((c.count / jobApps.length) * 100)}%` : "0%",
      ]),
    });
  } else if (params.reportType === "requisition_headcount") {
    rowCount = reqs.length;
    const totalTarget = reqs.reduce((s, r) => s + r.headcountTarget, 0);
    const totalFilled = reqs.reduce((s, r) => s + r.headcountFilled, 0);
    sections.push({
      type: "kpis",
      title: "Headcount Progress",
      kpis: [
        { label: "Requisitions", value: reqs.length },
        { label: "Headcount Target", value: totalTarget },
        { label: "Headcount Filled", value: totalFilled },
        { label: "Fill Rate", value: totalTarget > 0 ? `${Math.round((totalFilled / totalTarget) * 100)}%` : "0%" },
      ],
    });
    sections.push({
      type: "chart",
      title: "Target Headcount by Requisition",
      chartType: params.chartType,
      series: reqs.slice(0, 12).map((r) => ({
        label: r.title.slice(0, 24),
        value: r.headcountTarget,
        secondaryValue: r.headcountFilled,
      })),
      valueUnit: "roles",
    });
    sections.push({
      type: "table",
      title: "Requisition Headcount Table",
      columns: ["Reference", "Title", "Department", "Status", "Filled / Target", "Applications"],
      rows: reqs.map((r) => [
        r.reference,
        r.title,
        r.department,
        r.status,
        `${r.headcountFilled} / ${r.headcountTarget}`,
        jobApps.filter((a) => a.requisitionId === r.id).length,
      ]),
    });
  } else if (params.reportType === "pos_interest_overview") {
    const converted = jobApps.filter((a) => Boolean(a.originatingInterestId)).length;
    rowCount = interests.length;
    sections.push({
      type: "kpis",
      title: "POS Talent Pool (Separate from Employment)",
      kpis: [
        { label: "Interest Registrations", value: interests.length },
        { label: "Converted to Funded Roles", value: converted },
        { label: "Conversion Rate", value: interests.length > 0 ? `${Math.round((converted / interests.length) * 100)}%` : "0%" },
      ],
    });
    sections.push({
      type: "chart",
      title: "POS Interest Funnel",
      chartType: params.chartType,
      series: [
        { label: "Registrations", value: interests.length },
        { label: "Converted", value: converted },
      ],
      valueUnit: "registrants",
    });
  } else if (params.reportType === "ai_screening_summary") {
    const appIds = new Set(jobApps.map((a) => a.id));
    const evals = allEvals.filter((e) => appIds.has(e.applicationId));
    const tiers = ["strong_fit", "potential_fit", "weak_fit", "needs_review", "manual_only"];
    rowCount = tiers.length;
    sections.push({
      type: "kpis",
      title: "AI Screening Overview",
      kpis: [
        { label: "Evaluation Runs", value: evals.length },
        { label: "Strong Fit", value: jobApps.filter((a) => a.effectiveTier === "strong_fit").length },
        { label: "Needs Review", value: jobApps.filter((a) => a.effectiveTier === "needs_review").length },
        { label: "AI Opt-Out (Manual)", value: jobApps.filter((a) => a.aiOptOut).length },
      ],
    });
    sections.push({
      type: "chart",
      title: "Applicants by Fit Tier",
      chartType: params.chartType,
      series: tiers.map((t) => ({
        label: t.replace("_", " "),
        value: jobApps.filter((a) => a.effectiveTier === t).length,
      })),
      valueUnit: "applicants",
    });
  } else {
    const appIds = new Set(jobApps.map((a) => a.id));
    const mails =
      scopedReqIds === null
        ? allMails
        : allMails.filter((m) => Boolean(m.applicationId && appIds.has(m.applicationId)));
    const statuses = ["sent", "delivered", "queued", "failed", "bounced", "suppressed"];
    rowCount = statuses.length;
    sections.push({
      type: "kpis",
      title: "Communications Delivery Health",
      kpis: [
        { label: "Total Messages", value: mails.length },
        { label: "Sent / Delivered", value: mails.filter((m) => m.status === "sent" || m.status === "delivered").length },
        { label: "Failed / Bounced", value: mails.filter((m) => m.status === "failed" || m.status === "bounced").length },
        { label: "Suppressed", value: mails.filter((m) => m.status === "suppressed").length },
      ],
    });
    sections.push({
      type: "chart",
      title: "Messages by Delivery Status",
      chartType: params.chartType,
      series: statuses.map((s) => ({
        label: s,
        value: mails.filter((m) => m.status === s).length,
      })),
      valueUnit: "emails",
    });
  }

  const spec: ReportSpec = {
    title: params.title,
    summary:
      params.summary ||
      `Scoped recruitment report (${params.reportType.replace(/_/g, " ")}) generated from live QFL Careers data.`,
    queryType: params.reportType,
    filters: {
      department: params.department ?? null,
      cycle: params.cycle ?? null,
      chartType: params.chartType,
    },
    dataAsOf,
    sections,
  };

  return {
    spec,
    snapshot: { generatedAt: dataAsOf, sections, rowCount },
    rowCount,
  };
}

/**
 * Executes a single read-only, Zod-validated, RBAC-scoped AI tool and writes an audit record to ai_tool_calls.
 */
export async function executeAiTool(
  toolNameRaw: string,
  rawArgs: unknown,
  ctx: ToolExecutionContext
): Promise<ToolExecutionResult> {
  const started = Date.now();
  const db = await getDb();

  if (!(toolNameRaw in toolSchemas)) {
    const durationMs = Date.now() - started;
    await db.insert(aiToolCalls).values({
      id: newId("aitc"),
      userId: ctx.session.userId,
      conversationId: ctx.conversationId ?? null,
      messageId: ctx.messageId ?? null,
      toolName: toolNameRaw.slice(0, 60),
      argumentsJson: {},
      rowCount: 0,
      durationMs,
      status: "denied",
      errorMessage: "Unknown or disallowed tool name.",
    });
    return {
      toolName: toolNameRaw,
      arguments: {},
      rowCount: 0,
      durationMs,
      status: "denied",
      data: { error: `Tool "${toolNameRaw}" is not permitted.` },
      summary: `Blocked unknown tool "${toolNameRaw}"`,
    };
  }

  const toolName = toolNameRaw as AllowedToolName;
  const schema = toolSchemas[toolName];
  const parsedResult = schema.safeParse(rawArgs ?? {});

  if (!parsedResult.success) {
    const durationMs = Date.now() - started;
    const msg = parsedResult.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    await db.insert(aiToolCalls).values({
      id: newId("aitc"),
      userId: ctx.session.userId,
      conversationId: ctx.conversationId ?? null,
      messageId: ctx.messageId ?? null,
      toolName,
      argumentsJson: (typeof rawArgs === "object" && rawArgs !== null ? rawArgs : {}) as Record<string, unknown>,
      rowCount: 0,
      durationMs,
      status: "error",
      errorMessage: `Invalid arguments: ${msg}`,
    });
    return {
      toolName,
      arguments: {},
      rowCount: 0,
      durationMs,
      status: "error",
      data: { error: `Invalid arguments: ${msg}` },
      summary: `Argument validation failed for ${toolName}`,
    };
  }

  const args = parsedResult.data as Record<string, unknown>;
  const scopedReqIds = await getScopedRequisitionIds(ctx.session);
  const privacy = await getAiPrivacyAndRetentionSettings();

  try {
    let data: unknown = null;
    let rowCount = 0;
    let attachedReportId: string | undefined;
    let summary = "";

    if (toolName === "search_applicants") {
      const a = parsedResult.data as z.infer<typeof toolSchemas.search_applicants>;
      if (scopedReqIds !== null && scopedReqIds.length === 0) {
        data = { applicants: [], total: 0, piiRedacted: !privacy.allowPiiToOpenAi };
        rowCount = 0;
        summary = "0 applicants in assigned scope";
      } else {
        const rows = await db
          .select({
            app: applications,
            req: requisitions,
            ver: postingVersions,
          })
          .from(applications)
          .innerJoin(postingVersions, eq(applications.postingVersionId, postingVersions.id))
          .leftJoin(requisitions, eq(applications.requisitionId, requisitions.id))
          .where(and(eq(applications.intakeType, "application"), isNull(applications.deletedAt)))
          .orderBy(desc(applications.createdAt));

        let filtered = rows.filter(
          (r) => scopedReqIds === null || Boolean(r.app.requisitionId && scopedReqIds.includes(r.app.requisitionId))
        );
        if (a.stage) filtered = filtered.filter((r) => r.app.stage === a.stage);
        if (a.requisitionRef) {
          const refLow = a.requisitionRef.toLowerCase();
          filtered = filtered.filter((r) => r.req?.reference.toLowerCase().includes(refLow));
        }
        if (a.department) {
          const dLow = a.department.toLowerCase();
          filtered = filtered.filter((r) =>
            (r.req?.department || r.ver.publicContent.department || "").toLowerCase().includes(dLow)
          );
        }
        if (a.minScore !== undefined) {
          filtered = filtered.filter(
            (r) => r.app.effectiveScore !== null && r.app.effectiveScore >= a.minScore!
          );
        }
        if (a.q?.trim()) {
          const ql = a.q.trim().toLowerCase();
          filtered = filtered.filter(
            (r) =>
              r.app.contactSnapshot.fullName.toLowerCase().includes(ql) ||
              r.app.receiptRef.toLowerCase().includes(ql) ||
              r.ver.publicContent.title.toLowerCase().includes(ql)
          );
        }

        const sliced = filtered.slice(0, a.limit);
        rowCount = sliced.length;
        data = {
          totalMatched: filtered.length,
          piiRedacted: !privacy.allowPiiToOpenAi,
          applicants: sliced.map(({ app, req, ver }) => ({
            id: app.id,
            receiptRef: app.receiptRef,
            candidateLabel: privacy.allowPiiToOpenAi
              ? wrapUntrusted(app.contactSnapshot.fullName)
              : `Candidate ${app.receiptRef}`,
            city: app.contactSnapshot.city,
            roleTitle: ver.publicContent.title,
            requisitionRef: req?.reference ?? null,
            department: req?.department ?? ver.publicContent.department,
            stage: app.stage,
            effectiveScore: app.effectiveScore,
            effectiveTier: app.effectiveTier,
            aiOptOut: app.aiOptOut,
            firstReviewed: Boolean(app.firstReviewedAt),
            createdAt: app.createdAt.toISOString(),
          })),
        };
        summary = `Matched ${filtered.length} scoped applicants (returned ${rowCount})`;
      }
    } else if (toolName === "get_application_stats") {
      const a = parsedResult.data as z.infer<typeof toolSchemas.get_application_stats>;
      const rows = await db
        .select({ app: applications, req: requisitions })
        .from(applications)
        .leftJoin(requisitions, eq(applications.requisitionId, requisitions.id))
        .where(and(eq(applications.intakeType, "application"), isNull(applications.deletedAt)));

      const cutoff = a.days ? new Date(Date.now() - a.days * 86400_000) : null;
      const filtered = rows.filter((r) => {
        if (scopedReqIds !== null && (!r.app.requisitionId || !scopedReqIds.includes(r.app.requisitionId))) {
          return false;
        }
        if (a.department && !r.req?.department.toLowerCase().includes(a.department.toLowerCase())) return false;
        if (cutoff && r.app.createdAt < cutoff) return false;
        return true;
      });
      const scored = filtered.filter((r) => r.app.effectiveScore !== null);
      const avgScore =
        scored.length > 0
          ? Math.round(scored.reduce((s, r) => s + (r.app.effectiveScore || 0), 0) / scored.length)
          : null;

      rowCount = filtered.length;
      data = {
        totalApplications: filtered.length,
        awaitingFirstReview: filtered.filter((r) => r.app.stage === "new" && !r.app.firstReviewedAt).length,
        needsReview: filtered.filter((r) => r.app.effectiveTier === "needs_review").length,
        aiOptOutCount: filtered.filter((r) => r.app.aiOptOut).length,
        averageScore: avgScore,
        byTier: {
          strong_fit: filtered.filter((r) => r.app.effectiveTier === "strong_fit").length,
          potential_fit: filtered.filter((r) => r.app.effectiveTier === "potential_fit").length,
          weak_fit: filtered.filter((r) => r.app.effectiveTier === "weak_fit").length,
          needs_review: filtered.filter((r) => r.app.effectiveTier === "needs_review").length,
          manual_only: filtered.filter((r) => r.app.effectiveTier === "manual_only").length,
        },
      };
      summary = `Aggregated stats across ${rowCount} scoped applications`;
    } else if (toolName === "get_pipeline_funnel") {
      const a = parsedResult.data as z.infer<typeof toolSchemas.get_pipeline_funnel>;
      const rows = await db
        .select({ app: applications, req: requisitions })
        .from(applications)
        .leftJoin(requisitions, eq(applications.requisitionId, requisitions.id))
        .where(and(eq(applications.intakeType, "application"), isNull(applications.deletedAt)));

      const filtered = rows.filter((r) => {
        if (scopedReqIds !== null && (!r.app.requisitionId || !scopedReqIds.includes(r.app.requisitionId))) {
          return false;
        }
        if (a.requisitionRef && !r.req?.reference.toLowerCase().includes(a.requisitionRef.toLowerCase())) return false;
        if (a.department && !r.req?.department.toLowerCase().includes(a.department.toLowerCase())) return false;
        return true;
      });
      const stages = ["new", "shortlisted", "interview", "offer", "hired", "rejected", "declined", "withdrawn"];
      const total = filtered.length;
      const funnel = stages.map((stage) => {
        const count = filtered.filter((r) => r.app.stage === stage).length;
        return { stage, count, sharePercent: total > 0 ? Math.round((count / total) * 100) : 0 };
      });
      rowCount = funnel.length;
      data = { totalApplications: total, funnel };
      summary = `Computed pipeline funnel over ${total} applications`;
    } else if (toolName === "list_requisitions") {
      const a = parsedResult.data as z.infer<typeof toolSchemas.list_requisitions>;
      const [allReqs, allApps] = await Promise.all([
        db.select().from(requisitions).orderBy(desc(requisitions.updatedAt)),
        db
          .select({ id: applications.id, requisitionId: applications.requisitionId })
          .from(applications)
          .where(and(eq(applications.intakeType, "application"), isNull(applications.deletedAt))),
      ]);
      const countByReq = new Map<string, number>();
      for (const ap of allApps) {
        if (ap.requisitionId) countByReq.set(ap.requisitionId, (countByReq.get(ap.requisitionId) || 0) + 1);
      }

      let filtered = allReqs.filter((r) => scopedReqIds === null || scopedReqIds.includes(r.id));
      if (a.status) filtered = filtered.filter((r) => r.status === a.status);
      if (a.department) {
        filtered = filtered.filter((r) => r.department.toLowerCase().includes(a.department!.toLowerCase()));
      }
      if (a.onlyWithZeroApplications) {
        filtered = filtered.filter((r) => (countByReq.get(r.id) || 0) === 0);
      }

      const sliced = filtered.slice(0, a.limit);
      rowCount = sliced.length;
      data = {
        totalMatched: filtered.length,
        requisitions: sliced.map((r) => ({
          id: r.id,
          reference: r.reference,
          title: r.title,
          department: r.department,
          productLine: r.productLine,
          status: r.status,
          cycle: r.cycle,
          headcountFilled: r.headcountFilled,
          headcountTarget: r.headcountTarget,
          applicationCount: countByReq.get(r.id) || 0,
        })),
      };
      summary = `Listed ${rowCount} scoped requisitions`;
    } else if (toolName === "get_requisition_detail") {
      const a = parsedResult.data as z.infer<typeof toolSchemas.get_requisition_detail>;
      const allReqs = await db.select().from(requisitions);
      const match = allReqs.find(
        (r) => r.id === a.referenceOrId || r.reference.toLowerCase() === a.referenceOrId.toLowerCase()
      );
      if (!match) {
        data = { error: "Requisition not found." };
        rowCount = 0;
        summary = `Requisition ${a.referenceOrId} not found`;
      } else if (scopedReqIds !== null && !scopedReqIds.includes(match.id)) {
        const durationMs = Date.now() - started;
        await db.insert(aiToolCalls).values({
          id: newId("aitc"),
          userId: ctx.session.userId,
          conversationId: ctx.conversationId ?? null,
          messageId: ctx.messageId ?? null,
          toolName,
          argumentsJson: args,
          rowCount: 0,
          durationMs,
          status: "denied",
          errorMessage: "Outside user's requisition scope",
        });
        return {
          toolName,
          arguments: args,
          rowCount: 0,
          durationMs,
          status: "denied",
          data: { error: "Access denied: requisition is outside your assigned scope." },
          summary: `Denied out-of-scope requisition ${a.referenceOrId}`,
        };
      } else {
        const reqApps = await db
          .select()
          .from(applications)
          .where(and(eq(applications.requisitionId, match.id), isNull(applications.deletedAt)));
        rowCount = 1;
        data = {
          reference: match.reference,
          title: match.title,
          department: match.department,
          productLine: match.productLine,
          status: match.status,
          headcountFilled: match.headcountFilled,
          headcountTarget: match.headcountTarget,
          approvals: {
            contentApproved: Boolean(match.contentApprovedAt),
            fundingApproved: Boolean(match.fundingApprovedAt),
            payApproved: Boolean(match.payApprovedAt),
          },
          applicationCount: reqApps.length,
          stages: reqApps.reduce<Record<string, number>>((acc, x) => {
            acc[x.stage] = (acc[x.stage] || 0) + 1;
            return acc;
          }, {}),
        };
        summary = `Loaded requisition ${match.reference}`;
      }
    } else if (toolName === "search_cvs") {
      const a = parsedResult.data as z.infer<typeof toolSchemas.search_cvs>;
      const cvReqIds = await getUserCvAllowedReqIds(ctx.session);
      const effectiveReqIds =
        scopedReqIds === null
          ? cvReqIds
          : cvReqIds === null
          ? scopedReqIds
          : scopedReqIds.filter((id) => cvReqIds.includes(id));

      if (effectiveReqIds !== null && effectiveReqIds.length === 0) {
        data = { matches: [], note: "CV viewing is restricted for your role or assigned requisitions." };
        rowCount = 0;
        summary = "CV search returned 0 (CV view restricted)";
      } else {
        const like = `%${a.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
        const params: unknown[] = [a.q, like];
        let scopeClause = "";
        if (effectiveReqIds !== null) {
          params.push(effectiveReqIds);
          scopeClause = `AND a.requisition_id = ANY($${params.length}::text[])`;
        }
        params.push(a.limit);
        const rows = await rawQuery<{
          application_id: string;
          receipt_ref: string;
          full_name: string;
          stage: string;
          original_filename: string;
          extracted_text: string | null;
          redacted_text: string | null;
        }>(
          `SELECT a.id AS application_id, a.receipt_ref,
                  COALESCE(a.contact_snapshot->>'fullName', '') AS full_name,
                  a.stage, d.original_filename, d.extracted_text, d.redacted_text
           FROM documents d
           INNER JOIN applications a ON a.id = d.application_id
           WHERE d.deleted_at IS NULL AND d.scan_status = 'clean' AND a.deleted_at IS NULL
             ${scopeClause}
             AND (
               to_tsvector('english', COALESCE(d.extracted_text, '')) @@ websearch_to_tsquery('english', $1)
               OR COALESCE(d.extracted_text, '') ILIKE $2 ESCAPE '\\'
             )
           LIMIT $${params.length}`,
          params
        );
        rowCount = rows.length;
        data = {
          piiRedacted: !privacy.allowPiiToOpenAi,
          matches: rows.map((r) => {
            const sourceText = privacy.allowPiiToOpenAi
              ? r.extracted_text || ""
              : r.redacted_text || r.extracted_text || "";
            return {
              applicationId: r.application_id,
              receiptRef: r.receipt_ref,
              candidateLabel: privacy.allowPiiToOpenAi
                ? wrapUntrusted(r.full_name)
                : `Candidate ${r.receipt_ref}`,
              stage: r.stage,
              filename: r.original_filename,
              excerpt: wrapUntrusted(sourceText),
            };
          }),
        };
        summary = `Matched ${rowCount} clean CVs for "${a.q}"`;
      }
    } else if (toolName === "get_catalogue_stats") {
      const a = parsedResult.data as z.infer<typeof toolSchemas.get_catalogue_stats>;
      let profs = await db.select().from(roleProfiles);
      if (a.classification) profs = profs.filter((p) => p.classification === a.classification);
      if (a.batch) profs = profs.filter((p) => p.batch === a.batch);
      rowCount = profs.length;
      const byClass: Record<string, number> = {};
      const byDept: Record<string, number> = {};
      for (const p of profs) {
        byClass[p.classification] = (byClass[p.classification] || 0) + 1;
        byDept[p.department] = (byDept[p.department] || 0) + 1;
      }
      data = { totalProfiles: profs.length, byClassification: byClass, byDepartment: byDept };
      summary = `Summarised ${rowCount} catalogue role profiles`;
    } else if (toolName === "get_pos_interest_stats") {
      if (!ctx.session.allRequisitionsAccess) {
        const durationMs = Date.now() - started;
        await db.insert(aiToolCalls).values({
          id: newId("aitc"),
          userId: ctx.session.userId,
          conversationId: ctx.conversationId ?? null,
          messageId: ctx.messageId ?? null,
          toolName,
          argumentsJson: args,
          rowCount: 0,
          durationMs,
          status: "denied",
          errorMessage: "POS interest access requires recruitment-wide scope",
        });
        return {
          toolName,
          arguments: args,
          rowCount: 0,
          durationMs,
          status: "denied",
          data: { error: "Access denied: POS interest queue requires global recruitment access." },
          summary: "Denied POS interest stats (not in scope)",
        };
      }
      const [allPosts, allApps] = await Promise.all([
        db.select().from(postings).where(eq(postings.intakeType, "interest")),
        db.select().from(applications).where(isNull(applications.deletedAt)),
      ]);
      const interests = allApps.filter((a) => a.intakeType === "interest");
      const converted = allApps.filter((a) => a.intakeType === "application" && Boolean(a.originatingInterestId));
      rowCount = interests.length;
      data = {
        totalCampaigns: allPosts.length,
        openCampaigns: allPosts.filter((p) => p.state === "open").length,
        totalRegistrations: interests.length,
        convertedToFundedRoles: converted.length,
      };
      summary = `Summarised ${allPosts.length} POS campaigns and ${interests.length} registrations`;
    } else if (toolName === "get_communications_stats") {
      const a = parsedResult.data as z.infer<typeof toolSchemas.get_communications_stats>;
      const [allMails, allApps] = await Promise.all([
        db.select().from(emailMessages),
        db
          .select({ id: applications.id, requisitionId: applications.requisitionId })
          .from(applications)
          .where(isNull(applications.deletedAt)),
      ]);
      const allowedAppIds = new Set(
        allApps
          .filter((ap) => scopedReqIds === null || Boolean(ap.requisitionId && scopedReqIds.includes(ap.requisitionId)))
          .map((ap) => ap.id)
      );
      const cutoff = a.days ? new Date(Date.now() - a.days * 86400_000) : null;
      const mails = allMails.filter((m) => {
        if (scopedReqIds !== null && (!m.applicationId || !allowedAppIds.has(m.applicationId))) return false;
        if (cutoff && m.createdAt < cutoff) return false;
        return true;
      });
      rowCount = mails.length;
      const byStatus: Record<string, number> = {};
      for (const m of mails) byStatus[m.status] = (byStatus[m.status] || 0) + 1;
      data = { totalEmails: mails.length, byStatus };
      summary = `Summarised ${mails.length} scoped email messages`;
    } else if (toolName === "get_audit_events") {
      if (ctx.session.role !== "admin" && ctx.session.role !== "recruiter") {
        const durationMs = Date.now() - started;
        await db.insert(aiToolCalls).values({
          id: newId("aitc"),
          userId: ctx.session.userId,
          conversationId: ctx.conversationId ?? null,
          messageId: ctx.messageId ?? null,
          toolName,
          argumentsJson: args,
          rowCount: 0,
          durationMs,
          status: "denied",
          errorMessage: "Audit log requires Admin or Recruiter role",
        });
        return {
          toolName,
          arguments: args,
          rowCount: 0,
          durationMs,
          status: "denied",
          data: { error: "Audit events are restricted to Admin and Recruiter roles." },
          summary: "Denied audit events (role restricted)",
        };
      }
      const a = parsedResult.data as z.infer<typeof toolSchemas.get_audit_events>;
      let events = await db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(100);
      if (a.actionPrefix) {
        events = events.filter((e) => e.action.startsWith(a.actionPrefix!));
      }
      const sliced = events.slice(0, a.limit);
      rowCount = sliced.length;
      data = {
        events: sliced.map((e) => ({
          action: e.action,
          actorRole: e.actorRole,
          entityType: e.entityType,
          entityId: e.entityId,
          createdAt: e.createdAt.toISOString(),
        })),
      };
      summary = `Retrieved ${rowCount} audit log entries`;
    } else if (toolName === "create_report") {
      const a = parsedResult.data as z.infer<typeof toolSchemas.create_report>;
      const built = await buildLiveReportSpec(ctx.session, a);
      const reportId = newId("rep");
      await db.insert(aiReports).values({
        id: reportId,
        userId: ctx.session.userId,
        conversationId: ctx.conversationId ?? null,
        title: built.spec.title,
        specJson: built.spec,
        snapshotJson: built.snapshot,
        filtersJson: built.spec.filters || {},
        dataAsOf: new Date(built.spec.dataAsOf),
      });
      attachedReportId = reportId;
      rowCount = built.rowCount;
      data = { reportId, reportSpec: built.spec };
      summary = `Generated & saved report "${built.spec.title}" (${rowCount} rows)`;
    }

    const durationMs = Date.now() - started;
    await db.insert(aiToolCalls).values({
      id: newId("aitc"),
      userId: ctx.session.userId,
      conversationId: ctx.conversationId ?? null,
      messageId: ctx.messageId ?? null,
      toolName,
      argumentsJson: args,
      rowCount,
      durationMs,
      status: "ok",
    });

    return {
      toolName,
      arguments: args,
      rowCount,
      durationMs,
      status: "ok",
      data,
      attachedReportId,
      summary,
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : "Tool execution failed";
    await db.insert(aiToolCalls).values({
      id: newId("aitc"),
      userId: ctx.session.userId,
      conversationId: ctx.conversationId ?? null,
      messageId: ctx.messageId ?? null,
      toolName,
      argumentsJson: args,
      rowCount: 0,
      durationMs,
      status: "error",
      errorMessage: msg.slice(0, 400),
    });
    return {
      toolName,
      arguments: args,
      rowCount: 0,
      durationMs,
      status: "error",
      data: { error: msg },
      summary: `Tool ${toolName} failed`,
    };
  }
}
