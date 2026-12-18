import { redirect, notFound } from "next/navigation";
import { getServerStaffSession, AuthError } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { getApplicationDetailForStaff } from "@/services/application-ops-service";
import { AdminShell } from "@/components/admin/AdminShell";
import { ApplicationDetailClient } from "@/components/admin/ApplicationDetailClient";
import { DomainError } from "@/services/jobs-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminApplicationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const { id } = await params;

  try {
    const detail = await getApplicationDetailForStaff(id, session);
    const serialised = JSON.parse(JSON.stringify(detail));
    const caps = getAdminCapabilities(session);
    return (
      <AdminShell session={session}>
        <ApplicationDetailClient
          initialDetail={serialised}
          canDecide={caps.canDecide}
          canAddNotes={caps.canAddNotes}
          canViewPosInterest={caps.canViewPosInterest}
        />
      </AdminShell>
    );
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) {
      notFound();
    }
    if (err instanceof AuthError) {
      return (
        <AdminShell session={session}>
          <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-red-900">
            <h1 className="text-lg font-bold">Access Denied</h1>
            <p className="mt-1 text-sm">{err.message}</p>
          </div>
        </AdminShell>
      );
    }
    throw err;
  }
}

