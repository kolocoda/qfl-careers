import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin/AdminShell";
import { ProfileClient } from "@/components/admin/ProfileClient";
import { getServerStaffSession } from "@/lib/auth";
import { getStaffProfile } from "@/services/profile-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function ProAdminProfilePage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const initial = await getStaffProfile(session);

  return (
    <AdminShell session={session}>
      <ProfileClient initial={initial} />
    </AdminShell>
  );
}
