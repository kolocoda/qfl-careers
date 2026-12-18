import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getServerStaffSession, getScopedRequisitionIds } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { getDb } from "@/db/client";
import { requisitions, users } from "@/db/schema";
import { AdminShell } from "@/components/admin/AdminShell";
import { ApplicationsInboxClient } from "@/components/admin/ApplicationsInboxClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminApplicationsPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const caps = getAdminCapabilities(session);
  const db = await getDb();
  const scopedReqIds = await getScopedRequisitionIds(session);
  const [allStaff, allReqs] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, role: users.role })
      .from(users)
      .where(eq(users.isActive, true)),
    db.select({ id: requisitions.id, reference: requisitions.reference, title: requisitions.title, rubricId: requisitions.activeRubricVersionId }).from(requisitions),
  ]);

  const visibleReqs =
    scopedReqIds === null ? allReqs : allReqs.filter((r) => scopedReqIds.includes(r.id));

  return (
    <AdminShell session={session}>
      <ApplicationsInboxClient
        staffList={allStaff}
        requisitions={visibleReqs}
        canExport={caps.canExport}
        canDecide={caps.canDecide}
      />
    </AdminShell>
  );
}

