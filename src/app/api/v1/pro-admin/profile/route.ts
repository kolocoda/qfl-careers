import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkStaffOrigin } from "@/lib/passkey-origin";
import { parseStrictJson } from "@/lib/security/input-guard";
import { getStaffProfile } from "@/services/profile-service";
import { recordChainedAuditLog } from "@/services/security-events-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "profile:view");
    const profile = await getStaffProfile(session);
    return jsonOk(profile, 200, { "Cache-Control": "no-store" });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    checkStaffOrigin(req);
    const { session } = await requireStaffRequest(req, {}, "profile:update");
    const input = await parseStrictJson(req, patchSchema, { maxBytes: 8 * 1024 });
    const db = await getDb();
    const now = new Date();

    await db
      .update(users)
      .set({ name: input.name, updatedAt: now })
      .where(eq(users.id, session.userId));

    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "profile:update",
      entityType: "user",
      entityId: session.userId,
      metadata: { updatedFields: ["name"] },
      ipAddress: getClientIp(req),
      userAgent: req.headers.get("user-agent"),
    });

    return jsonOk(
      { id: session.userId, name: input.name, updatedAt: now.toISOString() },
      200,
      { "Cache-Control": "no-store" }
    );
  } catch (err) {
    return handleApiError(err, req);
  }
}
