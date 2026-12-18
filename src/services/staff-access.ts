import { and, eq, isNull } from "drizzle-orm";
import { withTransaction, type AppDb } from "@/db/client";
import { emailMessages, outbox, sessions, staffPasskeys, users } from "@/db/schema";
import { hashPassword, newId, randomToken } from "@/lib/crypto";
import { renderEmailTemplate } from "@/lib/email";
import { getAppOrigin, isEmailTestSinkOnly } from "@/lib/env";
import { sendQueuedInvitation } from "./worker-service";

type Staff = Pick<typeof users.$inferSelect, "id" | "email" | "name" | "role">;
type Notice = "staff_invite" | "staff_reset" | "password_changed" | "passkey_registered" | "passkey_removed" | "staff_recovery";

export async function queueStaffNotice(tx: AppDb, staff: Staff, name: Notice, temporaryPassword?: string) {
  const id = newId("mail");
  const jobId = newId("obx");
  await tx.insert(emailMessages).values({
    id, deliveryKey: name + ":" + id, recipientEmail: staff.email, recipientName: staff.name,
    ...renderEmailTemplate(name, {
      staffName: staff.name, role: staff.role === "admin" ? "Administrator" : staff.role.replaceAll("_", " "),
      loginUrl: getAppOrigin() + "/pro-admin/login",
      setupNote: staff.role === "admin" ? "Save your administrator recovery codes offline when they appear. You’ll only see them once." : "",
      ...(temporaryPassword ? { temporaryPassword } : {}),
    }),
  });
  await tx.insert(outbox).values({
    id: jobId, operationKey: "email:" + id, topic: "send_email", payload: { emailMessageId: id },
    status: "pending", dueAt: new Date(),
  });
  return jobId;
}

export async function createStaffAccount(account: typeof users.$inferInsert, temporaryPassword: string) {
  const jobId = await withTransaction(async tx => {
    const [staff] = await tx.insert(users).values(account).returning();
    return queueStaffNotice(tx, staff, "staff_invite", temporaryPassword);
  });

  // The account has committed. A mail outage must not lose the one-time password handoff.
  const outcome = await sendQueuedInvitation(jobId).catch(() => "queued" as const);
  const status = outcome === "sent" && isEmailTestSinkOnly() ? "local" : outcome;
  const messages = {
    sent: "Resend accepted the welcome email.",
    local: "The welcome email was saved to the local mail sink. No email was sent externally.",
    suppressed: "The welcome email was blocked after a bounce or complaint. Check the recipient address.",
    retrying: "The welcome email could not be sent. The worker will retry it. Check Pipeline for details.",
    queued: "Welcome email queued. Check Communications for delivery status.",
  };
  return { status, message: messages[status] };
}

export const clearSetup = { setupTokenHash: null, setupExpiresAt: null, mfaCodeHash: null, mfaCodeExpiresAt: null };

export function temporaryAccess() {
  const temporaryPassword = randomToken(16);
  const temporaryPasswordUntil = new Date(Date.now() + 24 * 3600_000);
  return {
    fields: { ...clearSetup, passwordHash: hashPassword(temporaryPassword), temporaryPasswordUntil,
      mfaRequired: true, failedLoginCount: 0, lockedUntil: null, updatedAt: new Date() },
    handoff: { temporaryPassword, temporaryPasswordUntil },
  };
}

export async function endAccess(tx: AppDb, userId: string) {
  await tx.update(sessions).set({ revokedAt: new Date(), stepupVerifiedUntil: null })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

export async function removeAllPasskeys(tx: AppDb, user: Staff) {
  const removed = await tx.delete(staffPasskeys).where(eq(staffPasskeys.userId, user.id)).returning();
  await tx.update(users).set({ recoveryHashes: [], updatedAt: new Date() }).where(eq(users.id, user.id));
  if (removed.length) await queueStaffNotice(tx, user, "passkey_removed");
}
