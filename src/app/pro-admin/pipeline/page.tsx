import { redirect } from "next/navigation";
import { desc, eq, sql } from "drizzle-orm";
import { getServerStaffSession } from "@/lib/auth";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { getDb } from "@/db/client";
import { aiToolCalls, auditLog, outbox, users } from "@/db/schema";
import { AdminShell } from "@/components/admin/AdminShell";
import { PipelineClient } from "@/components/admin/PipelineClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminPipelinePage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  if (session.role !== "admin" && session.role !== "recruiter") {
    return (
      <AdminShell session={session}>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
          <h1 className="text-lg font-bold">Restricted to HR / Operations Staff</h1>
          <p className="mt-1 text-sm">
            Pipeline queue inspection and global audit logs require Admin or Recruiter access.
          </p>
        </div>
      </AdminShell>
    );
  }

  const db = await getDb();
  const isOrgAdmin = session.role === "admin";
  const auditScopeWhere = isOrgAdmin ? undefined : eq(auditLog.actorId, session.userId);
  const toolScopeWhere = isOrgAdmin ? undefined : eq(aiToolCalls.userId, session.userId);

  const [jobs, audits, toolCallRows, auditTotalRows, toolTotalRows] = await Promise.all([
    db
      .select({
        id: outbox.id,
        operationKey: outbox.operationKey,
        topic: outbox.topic,
        status: outbox.status,
        attempts: outbox.attempts,
        maxAttempts: outbox.maxAttempts,
        lastError: outbox.lastError,
        createdAt: outbox.createdAt,
        completedAt: outbox.completedAt,
      })
      .from(outbox)
      .orderBy(desc(outbox.createdAt))
      .limit(50),
    db
      .select({
        id: auditLog.id,
        actorId: auditLog.actorId,
        actorRole: auditLog.actorRole,
        actorName: users.name,
        action: auditLog.action,
        entityType: auditLog.entityType,
        entityId: auditLog.entityId,
        metadata: auditLog.metadata,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .leftJoin(users, eq(auditLog.actorId, users.id))
      .where(auditScopeWhere)
      .orderBy(desc(auditLog.createdAt))
      .limit(20),
    db
      .select({
        id: aiToolCalls.id,
        toolName: aiToolCalls.toolName,
        argumentsJson: aiToolCalls.argumentsJson,
        rowCount: aiToolCalls.rowCount,
        durationMs: aiToolCalls.durationMs,
        status: aiToolCalls.status,
        errorMessage: aiToolCalls.errorMessage,
        createdAt: aiToolCalls.createdAt,
        userName: users.name,
      })
      .from(aiToolCalls)
      .leftJoin(users, eq(aiToolCalls.userId, users.id))
      .where(toolScopeWhere)
      .orderBy(desc(aiToolCalls.createdAt))
      .limit(20),
    db.select({ count: sql<number>`count(*)::int` }).from(auditLog).where(auditScopeWhere),
    db.select({ count: sql<number>`count(*)::int` }).from(aiToolCalls).where(toolScopeWhere),
  ]);

  const caps = getAdminCapabilities(session);
  return (
    <AdminShell session={session}>
      <PipelineClient
        jobs={JSON.parse(JSON.stringify(jobs))}
        audits={JSON.parse(JSON.stringify(audits))}
        toolCalls={JSON.parse(JSON.stringify(toolCallRows))}
        totalAudits={auditTotalRows[0]?.count ?? audits.length}
        totalToolCalls={toolTotalRows[0]?.count ?? toolCallRows.length}
        canOperate={session.role === "admin" || session.role === "recruiter"}
        canViewAegis={caps.canViewAegis}
      />
    </AdminShell>
  );
}
