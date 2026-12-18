import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { getDb } from "@/db/client";
import { roleProfiles } from "@/db/schema";
import { AdminShell } from "@/components/admin/AdminShell";
import { SearchResultsClient } from "@/components/admin/SearchResultsClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminSearchPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const caps = getAdminCapabilities(session);
  const db = await getDb();
  const rows = await db.select({ department: roleProfiles.department }).from(roleProfiles);
  const departments = Array.from(new Set(rows.map((r) => r.department))).sort();

  return (
    <AdminShell session={session}>
      <Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading search…</div>}>
        <SearchResultsClient
          departments={departments}
          canViewCv={caps.canViewCv}
          canViewPosInterest={caps.canViewPosInterest}
        />
      </Suspense>
    </AdminShell>
  );
}
