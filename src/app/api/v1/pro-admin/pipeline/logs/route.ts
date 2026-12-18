import { NextRequest } from "next/server";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { aiToolCalls, auditLog, users } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, { roles: ["admin", "recruiter"] }, "pipeline:logs:list");
    const isOrgAdmin = session.role === "admin";

    const sp = req.nextUrl.searchParams;
    const tab = sp.get("tab") === "ai_tools" ? "ai_tools" : "audit";
    const q = (sp.get("q") || "").trim().toLowerCase();
    const role = (sp.get("role") || "").trim();
    const actionOrTool = (sp.get("filter") || "").trim();
    const status = (sp.get("status") || "").trim();
    const from = (sp.get("from") || "").trim();
    const to = (sp.get("to") || "").trim();
    const limit = Math.min(100, Math.max(10, Number(sp.get("limit") || 50)));
    const offset = Math.max(0, Number(sp.get("offset") || 0));

    const db = await getDb();
    const fromDate = from ? new Date(`${from}T00:00:00Z`) : null;
    const toDate = to ? new Date(`${to}T23:59:59.999Z`) : null;

    if (tab === "ai_tools") {
      const conditions = [];
      if (!isOrgAdmin) conditions.push(eq(aiToolCalls.userId, session.userId));
      if (actionOrTool) conditions.push(eq(aiToolCalls.toolName, actionOrTool));
      if (status) conditions.push(eq(aiToolCalls.status, status));
      if (fromDate && !Number.isNaN(fromDate.getTime())) {
        conditions.push(gte(aiToolCalls.createdAt, fromDate));
      }
      if (toDate && !Number.isNaN(toDate.getTime())) {
        conditions.push(lte(aiToolCalls.createdAt, toDate));
      }
      if (q) {
        conditions.push(
          sql`strpos(lower(concat_ws(' ', ${aiToolCalls.toolName}, ${aiToolCalls.status}, COALESCE(${aiToolCalls.errorMessage}, ''), ${aiToolCalls.argumentsJson}::text, COALESCE(${users.name}, ''))), ${q}) > 0`
        );
      }

      const where = conditions.length ? and(...conditions) : undefined;
      const [rows, totalRows, allForStats] = await Promise.all([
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
            userRole: users.role,
          })
          .from(aiToolCalls)
          .leftJoin(users, eq(aiToolCalls.userId, users.id))
          .where(where)
          .orderBy(desc(aiToolCalls.createdAt))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(aiToolCalls)
          .leftJoin(users, eq(aiToolCalls.userId, users.id))
          .where(where),
        db
          .select({
            toolName: aiToolCalls.toolName,
            status: aiToolCalls.status,
            durationMs: aiToolCalls.durationMs,
            createdAt: aiToolCalls.createdAt,
          })
          .from(aiToolCalls)
          .where(isOrgAdmin ? undefined : eq(aiToolCalls.userId, session.userId))
          .orderBy(desc(aiToolCalls.createdAt))
          .limit(1000),
      ]);

      const byDay = new Map<string, { date: string; total: number; errors: number }>();
      const byTool = new Map<string, number>();
      let errorCount = 0;
      let totalDuration = 0;
      for (const r of allForStats) {
        const day = r.createdAt.toISOString().slice(0, 10);
        const cur = byDay.get(day) || { date: day, total: 0, errors: 0 };
        cur.total++;
        if (r.status !== "ok") {
          cur.errors++;
          errorCount++;
        }
        byDay.set(day, cur);
        byTool.set(r.toolName, (byTool.get(r.toolName) || 0) + 1);
        totalDuration += r.durationMs || 0;
      }

      const dailySeries = buildLast14DaysSeries(byDay);
      const topBreakdown = Array.from(byTool.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([label, count]) => ({ label, count }));

      return jsonOk({
        tab: "ai_tools",
        total: totalRows[0]?.count ?? 0,
        limit,
        offset,
        items: rows,
        facets: {
          filters: Array.from(byTool.keys()).sort(),
          roles: [],
        },
        analytics: {
          totalScanned: allForStats.length,
          errorCount,
          avgDurationMs: allForStats.length ? Math.round(totalDuration / allForStats.length) : 0,
          uniqueCategories: byTool.size,
          dailySeries,
          topBreakdown,
        },
      });
    }

    // Immutable Business Audit Log
    const conditions = [];
    if (!isOrgAdmin) conditions.push(eq(auditLog.actorId, session.userId));
    if (role) conditions.push(eq(auditLog.actorRole, role));
    if (actionOrTool) conditions.push(eq(auditLog.action, actionOrTool));
    if (fromDate && !Number.isNaN(fromDate.getTime())) {
      conditions.push(gte(auditLog.createdAt, fromDate));
    }
    if (toDate && !Number.isNaN(toDate.getTime())) {
      conditions.push(lte(auditLog.createdAt, toDate));
    }
    if (q) {
      conditions.push(
        sql`strpos(lower(concat_ws(' ', COALESCE(${auditLog.actorRole}, 'system'), ${auditLog.action}, ${auditLog.entityType}, ${auditLog.entityId}, ${auditLog.metadata}::text, COALESCE(${users.name}, ''))), ${q}) > 0`
      );
    }

    const where = conditions.length ? and(...conditions) : undefined;
    const [rows, totalRows, allForStats] = await Promise.all([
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
          ipAddress: auditLog.ipAddress,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .leftJoin(users, eq(auditLog.actorId, users.id))
        .where(where)
        .orderBy(desc(auditLog.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(auditLog)
        .leftJoin(users, eq(auditLog.actorId, users.id))
        .where(where),
      db
        .select({
          action: auditLog.action,
          actorRole: auditLog.actorRole,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .where(isOrgAdmin ? undefined : eq(auditLog.actorId, session.userId))
        .orderBy(desc(auditLog.createdAt))
        .limit(1500),
    ]);

    const byDay = new Map<string, { date: string; total: number; errors: number }>();
    const byAction = new Map<string, number>();
    const rolesSet = new Set<string>();
    let securityRelated = 0;

    for (const r of allForStats) {
      const day = r.createdAt.toISOString().slice(0, 10);
      const cur = byDay.get(day) || { date: day, total: 0, errors: 0 };
      cur.total++;
      const isAlert = /fail|denied|block|disqualify|revoke|tamper|aegis/i.test(r.action);
      if (isAlert) {
        cur.errors++;
        securityRelated++;
      }
      byDay.set(day, cur);
      byAction.set(r.action, (byAction.get(r.action) || 0) + 1);
      if (r.actorRole) rolesSet.add(r.actorRole);
    }

    const dailySeries = buildLast14DaysSeries(byDay);
    const topBreakdown = Array.from(byAction.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([label, count]) => ({ label, count }));

    return jsonOk({
      tab: "audit",
      total: totalRows[0]?.count ?? 0,
      limit,
      offset,
      items: rows,
      facets: {
        filters: Array.from(byAction.keys()).sort(),
        roles: Array.from(rolesSet).sort(),
      },
      analytics: {
        totalScanned: allForStats.length,
        errorCount: securityRelated,
        avgDurationMs: 0,
        uniqueCategories: byAction.size,
        dailySeries,
        topBreakdown,
      },
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}

function buildLast14DaysSeries(
  byDay: Map<string, { date: string; total: number; errors: number }>
) {
  const out: Array<{ date: string; label: string; total: number; errors: number }> = [];
  const today = new Date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    const entry = byDay.get(key) || { date: key, total: 0, errors: 0 };
    out.push({
      date: key,
      label: d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }),
      total: entry.total,
      errors: entry.errors,
    });
  }
  return out;
}
