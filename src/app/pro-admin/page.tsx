import Link from "next/link";
import { redirect } from "next/navigation";
import { isNull } from "drizzle-orm";
import { getScopedRequisitionIds, getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { getDb } from "@/db/client";
import { applications, emailMessages, evaluations, outbox, postings, requisitions, roleProfiles } from "@/db/schema";
import { AdminShell } from "@/components/admin/AdminShell";
import { ArrowRight, Briefcase, Inbox, AlertTriangle, MailWarning, Sparkles, BookOpen } from "lucide-react";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminOverviewPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const db = await getDb();
  const scopedReqIds = await getScopedRequisitionIds(session);

  const [allReqs, allPosts, allApps, allEvals, allMails, allJobs, profiles] = await Promise.all([
    db.select().from(requisitions),
    db.select().from(postings),
    db.select().from(applications).where(isNull(applications.deletedAt)),
    db.select().from(evaluations),
    db.select().from(emailMessages),
    db.select().from(outbox),
    db.select({ id: roleProfiles.id }).from(roleProfiles),
  ]);

  const reqs = scopedReqIds === null ? allReqs : allReqs.filter((r) => scopedReqIds.includes(r.id));
  const posts =
    scopedReqIds === null
      ? allPosts
      : allPosts.filter((p) => Boolean(p.requisitionId && scopedReqIds.includes(p.requisitionId)));
  const apps =
    scopedReqIds === null
      ? allApps
      : allApps.filter((a) => Boolean(a.requisitionId && scopedReqIds.includes(a.requisitionId)));
  const appIds = new Set(apps.map((a) => a.id));
  const evals = scopedReqIds === null ? allEvals : allEvals.filter((e) => appIds.has(e.applicationId));
  const mails =
    scopedReqIds === null
      ? allMails
      : allMails.filter((m) => Boolean(m.applicationId && appIds.has(m.applicationId)));
  const caps = getAdminCapabilities(session);

  const jobApps = apps.filter((a) => a.intakeType === "application");
  const interests = apps.filter((a) => a.intakeType === "interest");

  const kpis = [
    {
      label: "Open requisitions",
      value: reqs.filter((r) => r.status === "open").length,
      sub: `${posts.filter((p) => p.state === "open" && p.intakeType === "application").length} live postings`,
      href: "/pro-admin/jobs",
      icon: Briefcase,
      visible: caps.canViewJobs,
    },
    {
      label: "Awaiting first review",
      value: jobApps.filter((a) => a.stage === "new" && !a.firstReviewedAt).length,
      sub: `${jobApps.length} scoped applications`,
      href: "/pro-admin/applications?needsAttention=pending",
      icon: Inbox,
      visible: caps.canViewApplications,
    },
    {
      label: "Needs review / blocked",
      value: evals.filter((e) => e.status === "needs_review" || e.status === "blocked").length,
      sub: "Missing evidence or manual check",
      href: "/pro-admin/applications?needsAttention=manual",
      icon: AlertTriangle,
      visible: caps.canViewApplications,
    },
    {
      label: "Failed deliveries / jobs",
      value:
        mails.filter((m) => m.status === "failed" || m.status === "bounced").length +
        allJobs.filter((j) => j.status === "failed" || j.status === "dead_letter").length,
      sub: `${allJobs.filter((j) => j.status === "pending").length} pending in outbox`,
      href: "/pro-admin/pipeline",
      icon: MailWarning,
      visible: caps.canViewPipeline,
    },
    {
      label: "POS Interest Queue",
      value: interests.length,
      sub: `${posts.filter((p) => p.state === "open" && p.intakeType === "interest").length} active campaigns`,
      href: "/pro-admin/interest",
      icon: Sparkles,
      visible: caps.canViewPosInterest,
    },
    {
      label: "Catalogue Profiles",
      value: profiles.length,
      sub: "7 source batches reconciled",
      href: "/pro-admin/catalogue",
      icon: BookOpen,
      visible: caps.canViewCatalogue,
    },
  ].filter((k) => k.visible);

  return (
    <AdminShell session={session}>
      <div className="space-y-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Recruitment overview</h1>
          <p className="mt-1 text-sm text-slate-600">
            Welcome back, {session.name}. Here’s the activity for your assigned roles.
          </p>
        </div>

        <div className="metrics grid sm:grid-cols-2 lg:grid-cols-3">
          {kpis.map((kpi) => {
            const Icon = kpi.icon;
            return (
              <Link
                key={kpi.label}
                href={kpi.href}
                className="group rounded-xl border border-slate-200 bg-white p-5 shadow-2xs hover:border-orange-300 hover:shadow-md transition-all"
              >
                <div className="flex items-center justify-between">
                  <span className="metric-icon">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-orange-600 transition-colors" aria-hidden="true" />
                </div>
                <p className="mt-4 text-3xl font-bold tabular-nums text-slate-900">{kpi.value}</p>
                <p className="mt-1 text-sm font-semibold text-slate-800">{kpi.label}</p>
                <p className="mt-0.5 text-xs text-slate-500">{kpi.sub}</p>
              </Link>
            );
          })}
        </div>

        {/* Active Requisitions Headcount Table */}
        <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Requisitions &amp; headcount</h2>
              <p className="text-xs text-slate-500">Approved headcount vs recorded hires (POS interest excluded)</p>
            </div>
            <Link href="/pro-admin/jobs" className="text-xs font-semibold text-orange-700 hover:underline">
              Manage jobs →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3">Reference</th>
                  <th className="px-5 py-3">Role Title</th>
                  <th className="px-5 py-3">Department</th>
                  <th className="px-5 py-3">Headcount</th>
                  <th className="px-5 py-3">Applications</th>
                  <th className="px-5 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reqs.map((r) => {
                  const appCount = jobApps.filter((a) => a.requisitionId === r.id).length;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3 font-mono text-xs text-slate-600">{r.reference}</td>
                      <td className="px-5 py-3 font-semibold text-slate-900">{r.title}</td>
                      <td className="px-5 py-3 text-slate-600">{r.department}</td>
                      <td className="px-5 py-3 tabular-nums font-medium text-slate-900">
                        {r.headcountFilled} / {r.headcountTarget} filled
                      </td>
                      <td className="px-5 py-3 tabular-nums text-slate-700">{appCount}</td>
                      <td className="px-5 py-3">
                        <span className="rounded-full bg-teal-50 border border-teal-200 px-2.5 py-0.5 text-xs font-semibold text-teal-800">
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AdminShell>
  );
}
