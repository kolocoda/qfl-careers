import { redirect } from "next/navigation";
import { isNull } from "drizzle-orm";
import { getScopedRequisitionIds, getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { getDb } from "@/db/client";
import { applications, emailMessages, evaluations, overrides, requisitions } from "@/db/schema";
import { listSavedReports } from "@/services/intelligence-service";
import { AdminShell } from "@/components/admin/AdminShell";
import { AiReportsLibraryClient } from "@/components/admin/AiReportsLibraryClient";
import { BarChart3, Sparkles, Mail, Cpu } from "lucide-react";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminReportsPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const db = await getDb();
  const caps = getAdminCapabilities(session);
  const scopedReqIds = await getScopedRequisitionIds(session);

  const [allReqs, allApps, allEvals, allOverrides, allMails, savedAiReports] = await Promise.all([
    db.select().from(requisitions),
    db.select().from(applications).where(isNull(applications.deletedAt)),
    db.select().from(evaluations),
    db.select().from(overrides),
    db.select().from(emailMessages),
    listSavedReports(session),
  ]);

  const reqs = scopedReqIds === null ? allReqs : allReqs.filter((r) => scopedReqIds.includes(r.id));
  const apps =
    scopedReqIds === null
      ? allApps
      : allApps.filter((a) => Boolean(a.requisitionId && scopedReqIds.includes(a.requisitionId)));
  const appIds = new Set(apps.map((a) => a.id));
  const evals = scopedReqIds === null ? allEvals : allEvals.filter((e) => appIds.has(e.applicationId));
  const ovrs = scopedReqIds === null ? allOverrides : allOverrides.filter((o) => appIds.has(o.applicationId));
  const mails =
    scopedReqIds === null
      ? allMails
      : allMails.filter((m) => Boolean(m.applicationId && appIds.has(m.applicationId)));

  const jobApps = apps.filter((a) => a.intakeType === "application");
  const interests = apps.filter((a) => a.intakeType === "interest");

  const stages = ["new", "shortlisted", "interview", "offer", "hired", "rejected", "declined", "withdrawn"];
  const stageCounts = stages.map((s) => ({
    stage: s,
    count: jobApps.filter((a) => a.stage === s).length,
  }));

  const totalAiCostUsd = (evals.reduce((s, e) => s + (e.costUsdCents || 0), 0) / 100).toFixed(2);
  const totalTokens = evals.reduce((s, e) => s + (e.tokensUsed || 0), 0);
  const reviewedScored = jobApps.filter((a) => a.firstReviewedAt && a.currentEvaluationId).length;
  const overrideApps = new Set(ovrs.map((o) => o.applicationId)).size;
  const overrideRate = reviewedScored > 0 ? Math.round((overrideApps / reviewedScored) * 100) : 0;

  const operationalContent = (
    <div className="space-y-8">
      {/* Summary Cards */}
      <div className={`grid gap-4 sm:grid-cols-2 ${caps.canViewPosInterest ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase">Employment Intake</span>
            <BarChart3 className="h-4 w-4 text-orange-600" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">{jobApps.length}</p>
          <p className="mt-1 text-xs text-slate-500">
            {jobApps.filter((a) => a.stage === "hired").length} hired across {reqs.length} requisitions
          </p>
        </div>

        {caps.canViewPosInterest && (
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-semibold uppercase">POS Interest (Separate)</span>
              <Sparkles className="h-4 w-4 text-indigo-600" aria-hidden="true" />
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">{interests.length}</p>
            <p className="mt-1 text-xs text-slate-500">
              {jobApps.filter((a) => Boolean(a.originatingInterestId)).length} converted via invitation
            </p>
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase">AI Screening &amp; Override</span>
            <Cpu className="h-4 w-4 text-teal-700" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">${totalAiCostUsd}</p>
          <p className="mt-1 text-xs text-slate-500">
            {evals.length} runs · {totalTokens.toLocaleString()} tokens · {overrideRate}% override rate
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase">Email Delivery</span>
            <Mail className="h-4 w-4 text-slate-700" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums text-slate-900">
            {mails.filter((m) => m.status === "sent" || m.status === "delivered").length}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {mails.filter((m) => m.status === "failed" || m.status === "bounced").length} failed/bounced ·{" "}
            {mails.filter((m) => m.status === "suppressed").length} suppressed
          </p>
        </div>
      </div>

      {/* Employment Funnel */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <h2 className="text-base font-bold text-slate-900">Employment Funnel by Stage</h2>
        <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-8">
          {stageCounts.map((row) => (
            <div key={row.stage} className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-center">
              <p className="text-2xl font-bold tabular-nums text-slate-900">{row.count}</p>
              <p className="mt-1 text-xs font-semibold capitalize text-slate-600">{row.stage}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Headcount Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-bold text-slate-900">Requisition Headcount vs Filled</h2>
          <p className="text-xs text-slate-500">
            Contracted services (QFL-057) and proposed POS interest campaigns are excluded from employment headcount.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3">Reference</th>
                <th className="px-5 py-3">Role Title</th>
                <th className="px-5 py-3">Department</th>
                <th className="px-5 py-3">Product Line</th>
                <th className="px-5 py-3">Applications</th>
                <th className="px-5 py-3">Headcount Filled</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reqs.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-3 font-mono text-xs text-slate-600">{r.reference}</td>
                  <td className="px-5 py-3 font-semibold text-slate-900">{r.title}</td>
                  <td className="px-5 py-3 text-slate-600">{r.department}</td>
                  <td className="px-5 py-3 text-xs text-slate-600">{r.productLine}</td>
                  <td className="px-5 py-3 tabular-nums text-slate-700">
                    {jobApps.filter((a) => a.requisitionId === r.id).length}
                  </td>
                  <td className="px-5 py-3 tabular-nums font-semibold text-slate-900">
                    {r.headcountFilled} / {r.headcountTarget}
                  </td>
                  <td className="px-5 py-3">
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                      {r.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );

  return (
    <AdminShell session={session}>
      <AiReportsLibraryClient
        initialReports={JSON.parse(JSON.stringify(savedAiReports))}
        operationalContent={operationalContent}
        currentUserId={session.userId}
        isAdmin={session.role === "admin"}
        canUseIntelligence={caps.canUseIntelligence}
      />
    </AdminShell>
  );
}
