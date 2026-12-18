import { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { dependencyFindings, scanFindings, securityScans, users } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { runAegisSecurityScan } from "@/services/aegis-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireStaffRequest(req, { requireAegisView: true }, "aegis:scans:list");
    const db = await getDb();
    const [scans, latestDeps] = await Promise.all([
      db
        .select({
          scan: securityScans,
          triggeredByName: users.name,
        })
        .from(securityScans)
        .leftJoin(users, eq(securityScans.triggeredBy, users.id))
        .orderBy(desc(securityScans.startedAt))
        .limit(20),
      db.select().from(dependencyFindings).orderBy(desc(dependencyFindings.createdAt)).limit(100),
    ]);

    const latestScanId = scans[0]?.scan.id;
    const latestFindings = latestScanId
      ? await db.select().from(scanFindings).where(eq(scanFindings.scanId, latestScanId))
      : [];

    return jsonOk({
      scans: scans.map((s) => ({
        ...s.scan,
        triggeredByName: s.triggeredByName ?? "System",
        startedAt: s.scan.startedAt.toISOString(),
        completedAt: s.scan.completedAt?.toISOString() ?? null,
      })),
      latestFindings: latestFindings.map((f) => ({
        ...f,
        createdAt: f.createdAt.toISOString(),
      })),
      dependencies: latestDeps.map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    // Run Scan does not require passkey step-up per Phase 6.3A, but is audit-logged
    const { session } = await requireStaffRequest(req, { requireAegisView: true }, "aegis:scans:run");
    const scan = await runAegisSecurityScan(session, "manual", ip);
    return jsonOk({ scan }, 201);
  } catch (err) {
    return handleApiError(err, req);
  }
}
