import { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { securityEvents, users } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireStaffRequest(req, { requireAegisView: true }, "aegis:events:detail");
    const { id } = await context.params;
    const db = await getDb();

    const rows = await db
      .select({ event: securityEvents, userName: users.name })
      .from(securityEvents)
      .leftJoin(users, eq(securityEvents.userId, users.id))
      .where(eq(securityEvents.id, id))
      .limit(1);

    if (!rows[0]) {
      return jsonOk({ error: { code: "NOT_FOUND", message: "Security event not found." } }, 404);
    }

    const target = rows[0].event;
    const relatedRows = await db
      .select({
        id: securityEvents.id,
        type: securityEvents.type,
        severity: securityEvents.severity,
        path: securityEvents.path,
        status: securityEvents.status,
        count: securityEvents.count,
        lastSeen: securityEvents.lastSeen,
      })
      .from(securityEvents)
      .where(eq(securityEvents.ip, target.ip))
      .orderBy(desc(securityEvents.lastSeen))
      .limit(15);

    return jsonOk({
      event: {
        ...target,
        userName: rows[0].userName ?? null,
        firstSeen: target.firstSeen.toISOString(),
        lastSeen: target.lastSeen.toISOString(),
        handledAt: target.handledAt?.toISOString() ?? null,
      },
      relatedEvents: relatedRows
        .filter((r) => r.id !== target.id)
        .map((r) => ({ ...r, lastSeen: r.lastSeen.toISOString() })),
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}
