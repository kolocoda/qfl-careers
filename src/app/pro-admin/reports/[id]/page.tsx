import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AuthError, getServerStaffSession } from "@/lib/auth";
import { getSavedReportById } from "@/services/intelligence-service";
import { DomainError } from "@/services/jobs-service";
import { AdminShell } from "@/components/admin/AdminShell";
import { ReportCardRenderer } from "@/components/admin/ReportCardRenderer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function SavedReportDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");
  const { id } = await params;

  try {
    const report = await getSavedReportById(id, session);
    return (
      <AdminShell session={session}>
        <div className="space-y-4">
          <Link
            href="/pro-admin/reports"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-orange-700 print:hidden"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Reports Library
          </Link>
          <ReportCardRenderer
            reportId={report.id}
            spec={JSON.parse(JSON.stringify(report.specJson))}
            ownerName={report.ownerName}
            canManage={session.role === "admin" || report.userId === session.userId}
          />
        </div>
      </AdminShell>
    );
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) notFound();
    if (err instanceof AuthError) {
      return (
        <AdminShell session={session}>
          <div className="rounded border border-red-200 bg-red-50 p-6 text-red-900">
            <h1 className="text-lg font-bold">Access Denied</h1>
            <p className="mt-1 text-sm">{err.message}</p>
          </div>
        </AdminShell>
      );
    }
    throw err;
  }
}
