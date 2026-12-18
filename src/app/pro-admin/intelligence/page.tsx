import { redirect } from "next/navigation";
import { getServerStaffSession } from "@/lib/auth";
import { listAiModels } from "@/services/ai-models-service";
import { getOpenAiApiKey } from "@/lib/env";
import { AdminShell } from "@/components/admin/AdminShell";
import { IntelligenceClient } from "@/components/admin/IntelligenceClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminIntelligencePage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  if (session.role !== "admin" && session.canUseIntelligence === false) {
    return (
      <AdminShell session={session}>
        <div className="rounded-md border border-amber-200 bg-amber-50 p-6 text-amber-950">
          <h1 className="text-lg font-bold">Intelligence Access Disabled</h1>
          <p className="mt-1 text-sm">
            Your account does not currently have Intelligence permission enabled. Contact an administrator.
          </p>
        </div>
      </AdminShell>
    );
  }

  const models = await listAiModels({ includeDisabled: false });

  return (
    <AdminShell session={session}>
      <IntelligenceClient
        initialModels={JSON.parse(JSON.stringify(models))}
        currentUserId={session.userId}
        canViewAllConversations={session.role === "admin" || Boolean(session.canViewAllIntelligence)}
        canViewAllUsage={session.role === "admin" || Boolean(session.canViewAllAiUsage)}
        hasOpenAiKey={Boolean(getOpenAiApiKey())}
      />
    </AdminShell>
  );
}
