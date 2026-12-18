import { redirect } from "next/navigation";
import { desc, eq, ne } from "drizzle-orm";
import { getServerStaffSession } from "@/lib/auth";
import { getDb } from "@/db/client";
import {
  aiUserLimits,
  privacyRequests,
  requisitionAssignments,
  requisitions,
  systemSettings,
  users,
  staffPasskeys,
} from "@/db/schema";
import { getAiPrivacyAndRetentionSettings, listAiModels } from "@/services/ai-models-service";
import { isAiLimitsEnforced } from "@/lib/env";
import { AdminShell } from "@/components/admin/AdminShell";
import { SettingsClient } from "@/components/admin/SettingsClient";
import { AiSettingsPanel } from "@/components/admin/AiSettingsPanel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  if (session.role !== "admin") {
    return (
      <AdminShell session={session}>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
          <h1 className="text-lg font-bold">Admin Access Required</h1>
          <p className="mt-1 text-sm">
            Staff accounts, RBAC assignments, system guardrails, AI models, and NDPA 2023 privacy requests are restricted to Admin users.
          </p>
        </div>
      </AdminShell>
    );
  }

  const db = await getDb();
  const [staffRows, passkeyRows, assignments, settings, privReqs, reqList, aiModelsList, userLimits, aiPrivacy] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        canPublish: users.canPublish,
        canDecide: users.canDecide,
        canExport: users.canExport,
        canViewCv: users.canViewCv,
        canApproveRubric: users.canApproveRubric,
        allRequisitionsAccess: users.allRequisitionsAccess,
        isActive: users.isActive,
      })
      .from(users)
      .where(ne(users.role, "system")),
    db.select({ userId: staffPasskeys.userId, createdAt: staffPasskeys.createdAt }).from(staffPasskeys),
    db.select().from(requisitionAssignments),
    db.select().from(systemSettings),
    db
      .select({
        id: privacyRequests.id,
        type: privacyRequests.type,
        requesterEmail: privacyRequests.requesterEmail,
        applicationRef: privacyRequests.applicationRef,
        status: privacyRequests.status,
        verifiedAt: privacyRequests.verifiedAt,
        completedAt: privacyRequests.completedAt,
        createdAt: privacyRequests.createdAt,
      })
      .from(privacyRequests)
      .orderBy(desc(privacyRequests.createdAt)),
    db.select({ id: requisitions.id, reference: requisitions.reference, title: requisitions.title }).from(requisitions),
    listAiModels({ includeDisabled: true }),
    db.select().from(aiUserLimits),
    getAiPrivacyAndRetentionSettings(),
  ]);

  const latestPasskeyByUser = new Map<string, Date>();
  for (const pk of passkeyRows) {
    const prev = latestPasskeyByUser.get(pk.userId);
    if (!prev || pk.createdAt > prev) {
      latestPasskeyByUser.set(pk.userId, pk.createdAt);
    }
  }
  const staff = staffRows.map((u) => ({
    ...u,
    passkeyCreatedAt: latestPasskeyByUser.get(u.id) ?? null,
  }));

  return (
    <AdminShell session={session}>
      <div className="space-y-8">
        <SettingsClient
          isAdmin={true}
          currentUserId={session.userId}
          staff={JSON.parse(JSON.stringify(staff))}
          assignments={JSON.parse(JSON.stringify(assignments))}
          settings={JSON.parse(JSON.stringify(settings))}
          privacyRequests={JSON.parse(JSON.stringify(privReqs))}
          requisitions={JSON.parse(JSON.stringify(reqList))}
        />
        <AiSettingsPanel
          initialModels={JSON.parse(JSON.stringify(aiModelsList))}
          staff={JSON.parse(JSON.stringify(staff))}
          userLimits={JSON.parse(JSON.stringify(userLimits))}
          initialAllowPii={aiPrivacy.allowPiiToOpenAi}
          initialRetentionDays={aiPrivacy.conversationRetentionDays}
          initialInsightsSchedule={aiPrivacy.insightsSchedule}
          enforceLimitsFlag={isAiLimitsEnforced()}
        />
      </div>
    </AdminShell>
  );
}
