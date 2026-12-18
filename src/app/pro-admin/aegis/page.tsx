import { redirect } from "next/navigation";
import { getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { AdminShell } from "@/components/admin/AdminShell";
import { AegisDashboardClient } from "@/components/admin/AegisDashboardClient";
import { getAegisOverview, getRuntimeVersionsInventory } from "@/services/aegis-service";
import { getStepUpStatus } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminAegisPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const caps = getAdminCapabilities(session);
  if (!caps.canViewAegis) {
    return (
      <AdminShell session={session}>
        <div className="rounded-md border border-red-200 bg-red-50 p-6 text-red-950">
          <h1 className="text-lg font-bold">403 — AEGIS Security Access Restricted</h1>
          <p className="mt-1 text-sm">
            The AEGIS Security Command Centre requires the <code className="font-mono">aegis:view</code> permission.
          </p>
        </div>
      </AdminShell>
    );
  }

  const [overview, runtimes, stepup] = await Promise.all([
    getAegisOverview(),
    getRuntimeVersionsInventory(),
    getStepUpStatus(session),
  ]);

  return (
    <AdminShell session={session}>
      <AegisDashboardClient
        initialOverview={JSON.parse(JSON.stringify(overview))}
        initialRuntimes={JSON.parse(JSON.stringify(runtimes))}
        initialStepUp={JSON.parse(JSON.stringify(stepup))}
        canManage={caps.canManageAegis}
        canViewStaffActivity={caps.canViewStaffActivity}
      />
    </AdminShell>
  );
}
