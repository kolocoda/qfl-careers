import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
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
  if (!session) redirect("/admin/login");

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
  const [jobs, audits, toolCallRows] = await Promise.all([
    db.select().from(outbox).orderBy(desc(outbox.createdAt)).limit(100),
    db.select().from(auditLog).orderBy(desc(auditLog.createdAt)).limit(80),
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
      .orderBy(desc(aiToolCalls.createdAt))
      .limit(80),
  ]);

  const caps = getAdminCapabilities(session);
  return (
    <AdminShell session={session}>
      <PipelineClient
        jobs={JSON.parse(JSON.stringify(jobs))}
        audits={JSON.parse(JSON.stringify(audits))}
        toolCalls={JSON.parse(JSON.stringify(toolCallRows))}
        canOperate={session.role === "admin" || session.role === "recruiter"}
        canViewAegis={caps.canViewAegis}
      />
    </AdminShell>
  );
}
