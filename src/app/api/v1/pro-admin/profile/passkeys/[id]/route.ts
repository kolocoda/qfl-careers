import { NextRequest } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, withTransaction } from "@/db/client";
import { sessions, staffPasskeys, users } from "@/db/schema";
import { AuthError, requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkStaffOrigin } from "@/lib/passkey-origin";
import { parseStrictJson } from "@/lib/security/input-guard";
import { recordChainedAuditLog } from "@/services/security-events-service";
import { queueStaffNotice } from "@/services/staff-access";
import { requireStepUp } from "@/services/stepup-service";
import { scheduleLocalWorkerDrain } from "@/services/worker-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    label: z.string().trim().min(1).max(64),
  })
  .strict();

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    checkStaffOrigin(req);
    const { session } = await requireStaffRequest(req, {}, "profile:passkeys:rename");
    const { id } = await context.params;
    const keyId = decodeURIComponent(id).trim();
    if (!keyId || keyId.length > 2048) {
      throw new AuthError(400, "INVALID_ID", "Invalid passkey ID.");
    }

    const input = await parseStrictJson(req, patchSchema, { maxBytes: 4 * 1024 });
    const db = await getDb();

    const updated = await db
      .update(staffPasskeys)
      .set({ label: input.label })
      .where(and(eq(staffPasskeys.id, keyId), eq(staffPasskeys.userId, session.userId)))
      .returning();

    if (updated.length === 0) {
      throw new AuthError(404, "PASSKEY_NOT_FOUND", "Passkey not found.");
    }

    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "auth:passkey_renamed",
      entityType: "staff_passkey",
      entityId: keyId,
      metadata: { label: input.label },
      ipAddress: getClientIp(req),
      userAgent: req.headers.get("user-agent"),
    });

    return jsonOk({ passkey: { id: updated[0].id, label: updated[0].label } }, 200, { "Cache-Control": "no-store" });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    checkStaffOrigin(req);
    const ip = getClientIp(req);
    const { session } = await requireStaffRequest(req, {}, "profile:passkeys:revoke");
    await requireStepUp(session, "profile:passkeys:revoke", ip);

    const { id } = await context.params;
    const keyId = decodeURIComponent(id).trim();
    if (!keyId || keyId.length > 2048) {
      throw new AuthError(400, "INVALID_ID", "Invalid passkey ID.");
    }

    const now = new Date();
    const removedLabel = await withTransaction(async (tx) => {
      const [user] = await tx
        .select({ id: users.id, email: users.email, name: users.name, role: users.role, isActive: users.isActive })
        .from(users)
        .where(eq(users.id, session.userId))
        .for("update");
      if (!user?.isActive) {
        throw new AuthError(401, "UNAUTHORIZED", "Account unavailable.");
      }

      const userPasskeys = await tx
        .select({ id: staffPasskeys.id, label: staffPasskeys.label })
        .from(staffPasskeys)
        .where(eq(staffPasskeys.userId, session.userId));

      const target = userPasskeys.find((p) => p.id === keyId);
      if (!target) {
        throw new AuthError(404, "PASSKEY_NOT_FOUND", "Passkey not found.");
      }
      if (userPasskeys.length <= 1) {
        throw new AuthError(
          409,
          "LAST_PASSKEY_PROTECTED",
          "You must keep at least one active passkey to sign in."
        );
      }
      if (session.passkeyId && keyId === session.passkeyId) {
        throw new AuthError(
          409,
          "CURRENT_SESSION_PASSKEY",
          "You cannot revoke the passkey used for your current session. Sign in with another passkey first."
        );
      }

      await tx
        .delete(staffPasskeys)
        .where(and(eq(staffPasskeys.id, keyId), eq(staffPasskeys.userId, session.userId)));

      await tx
        .update(sessions)
        .set({ revokedAt: now, stepupVerifiedUntil: null })
        .where(and(eq(sessions.userId, session.userId), eq(sessions.passkeyId, keyId), isNull(sessions.revokedAt)));

      await queueStaffNotice(tx, user, "passkey_removed");
      return target.label;
    });

    scheduleLocalWorkerDrain();
    await recordChainedAuditLog({
      actorId: session.userId,
      actorRole: session.role,
      action: "auth:passkey_revoked",
      entityType: "staff_passkey",
      entityId: keyId,
      metadata: { label: removedLabel },
      ipAddress: ip,
      userAgent: req.headers.get("user-agent"),
    });

    return jsonOk({ revoked: true, passkeyId: keyId }, 200, { "Cache-Control": "no-store" });
  } catch (err) {
    return handleApiError(err, req);
  }
}
