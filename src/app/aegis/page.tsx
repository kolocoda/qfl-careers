import { redirect } from "next/navigation";
import { getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AegisAliasPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");
  const caps = getAdminCapabilities(session);
  if (!caps.canViewAegis) redirect("/pro-admin");
  redirect("/pro-admin/aegis");
}
