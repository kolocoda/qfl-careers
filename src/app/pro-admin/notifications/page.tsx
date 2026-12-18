import { redirect } from "next/navigation";
import { AdminShell } from "@/components/admin/AdminShell";
import { NotificationsClient } from "@/components/admin/NotificationsClient";
import { getServerStaffSession } from "@/lib/auth";
import { listStaffNotifications } from "@/services/notifications-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function ProAdminNotificationsPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  const initial = await listStaffNotifications(session, { category: "all", limit: 80 });

  return (
    <AdminShell session={session}>
      <NotificationsClient initial={initial} />
    </AdminShell>
  );
}
