import { redirect } from "next/navigation";
import { getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { listEditableJobs } from "@/services/job-editor";
import { AdminShell } from "@/components/admin/AdminShell";
import { JobsManagerClient } from "@/components/admin/JobsManagerClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminJobsPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const caps = getAdminCapabilities(session);
  const items = await listEditableJobs(session);

  return (
    <AdminShell session={session}>
      <JobsManagerClient
        initialItems={items}
        canEditRubric={session.role !== "reviewer"}
        canPublish={caps.canPublish}
        canApproveRubric={caps.canApproveRubric}
        canApproveGates={caps.canApproveGates}
        canCreateFromCatalogue={caps.canEditCatalogue}
      />
    </AdminShell>
  );
}
