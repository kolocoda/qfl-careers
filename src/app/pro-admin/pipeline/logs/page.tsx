import { redirect } from "next/navigation";
import { getServerStaffSession } from "@/lib/auth";
import { AdminShell } from "@/components/admin/AdminShell";
import { AuditLogsExplorerClient } from "@/components/admin/AuditLogsExplorerClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminPipelineLogsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  if (session.role !== "admin" && session.role !== "recruiter") {
    return (
      <AdminShell session={session}>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
          <h1 className="text-lg font-bold">Restricted to HR / Operations Staff</h1>
          <p className="mt-1 text-sm">
            Full audit log exploration requires Admin or Recruiter access.
          </p>
        </div>
      </AdminShell>
    );
  }

  const sp = await searchParams;
  const initialTab = sp.tab === "ai_tools" ? "ai_tools" : "audit";

  return (
    <AdminShell session={session}>
      <AuditLogsExplorerClient initialTab={initialTab} />
    </AdminShell>
  );
}
