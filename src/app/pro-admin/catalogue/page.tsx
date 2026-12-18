import { redirect } from "next/navigation";
import { asc } from "drizzle-orm";
import { getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { getDb } from "@/db/client";
import { roleProfiles } from "@/db/schema";
import { AdminShell } from "@/components/admin/AdminShell";
import { CatalogueClient } from "@/components/admin/CatalogueClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminCataloguePage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const caps = getAdminCapabilities(session);
  const db = await getDb();
  const rows = await db.select().from(roleProfiles).orderBy(asc(roleProfiles.sourceId));

  return (
    <AdminShell session={session}>
      <CatalogueClient
        initialProfiles={rows}
        canEdit={caps.canEditCatalogue}
      />
    </AdminShell>
  );
}

