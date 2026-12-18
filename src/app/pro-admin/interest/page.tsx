import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { listApplicationsForStaff } from "@/services/application-ops-service";
import { getDb } from "@/db/client";
import { postings, postingVersions } from "@/db/schema";
import { AdminShell } from "@/components/admin/AdminShell";
import { InterestQueueClient } from "@/components/admin/InterestQueueClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminInterestPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const caps = getAdminCapabilities(session);
  if (!caps.canViewPosInterest) {
    return (
      <AdminShell session={session}>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
          <h1 className="text-lg font-bold">POS Interest Access Restricted</h1>
          <p className="mt-1 text-sm">
            The POS Interest Queue is only accessible to staff with organisation-wide requisition access.
          </p>
        </div>
      </AdminShell>
    );
  }

  const db = await getDb();
  const [interestData, openPostingRows] = await Promise.all([
    listApplicationsForStaff(session, { intakeType: "interest", limit: 100 }),
    db
      .select({
        id: postings.id,
        slug: postings.slug,
        title: postingVersions.publicContent,
      })
      .from(postings)
      .innerJoin(postingVersions, eq(postings.currentVersionId, postingVersions.id))
      .where(and(eq(postings.intakeType, "application"), eq(postings.state, "open"))),
  ]);

  const openRoles = openPostingRows.map((p) => ({
    id: p.id,
    slug: p.slug,
    title: p.title.title,
  }));

  return (
    <AdminShell session={session}>
      <InterestQueueClient
        items={interestData.items}
        openRoles={openRoles}
        canDecide={session.role === "admin" || session.canDecide}
      />
    </AdminShell>
  );
}

