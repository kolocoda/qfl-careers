import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { sessions, staffPasskeys, users } from "@/db/schema";
import { getAdminCapabilities } from "@/lib/admin-capabilities";
import { AuthError, getSessionIdleTimeoutMs, type StaffSession } from "@/lib/auth";
import { describeDeviceFromUserAgent, sanitizePasskeyTransports } from "@/lib/passkey-label";

export interface ProfilePasskeyDto {
  id: string;
  label: string;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
  isCurrentSessionKey: boolean;
}

export interface ProfileSessionDto {
  id: string;
  passkeyId: string | null;
  passkeyLabel: string;
  deviceLabel: string;
  ipAddress: string | null;
  lastActiveAt: string;
  expiresAt: string;
  createdAt: string;
  stepupElevated: boolean;
  isCurrent: boolean;
}

export interface StaffProfileDto {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    isActive: boolean;
    mfaRequired: boolean;
    lastLoginAt: string | null;
    createdAt: string;
    updatedAt: string;
    recoveryCodesRemaining: number | null;
  };
  passkeys: ProfilePasskeyDto[];
  activeSessions: ProfileSessionDto[];
  permissions: string[];
}

export async function getStaffProfile(session: StaffSession): Promise<StaffProfileDto> {
  const db = await getDb();
  const now = new Date();
  const minLastActive = new Date(now.getTime() - getSessionIdleTimeoutMs());

  const [userRows, passkeyRows, sessionRows] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        mfaRequired: users.mfaRequired,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
        recoveryHashes: users.recoveryHashes,
      })
      .from(users)
      .where(eq(users.id, session.userId))
      .limit(1),
    db
      .select({
        id: staffPasskeys.id,
        label: staffPasskeys.label,
        transports: staffPasskeys.transports,
        createdAt: staffPasskeys.createdAt,
        lastUsedAt: staffPasskeys.lastUsedAt,
      })
      .from(staffPasskeys)
      .where(eq(staffPasskeys.userId, session.userId))
      .orderBy(desc(staffPasskeys.createdAt)),
    db
      .select({
        id: sessions.id,
        passkeyId: sessions.passkeyId,
        passkeyLabel: staffPasskeys.label,
        ipAddress: sessions.ipAddress,
        userAgent: sessions.userAgent,
        lastActiveAt: sessions.lastActiveAt,
        expiresAt: sessions.expiresAt,
        stepupVerifiedUntil: sessions.stepupVerifiedUntil,
        createdAt: sessions.createdAt,
      })
      .from(sessions)
      .innerJoin(staffPasskeys, and(eq(staffPasskeys.id, sessions.passkeyId), eq(staffPasskeys.userId, sessions.userId)))
      .where(
        and(
          eq(sessions.userId, session.userId),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now),
          gt(sessions.lastActiveAt, minLastActive)
        )
      )
      .orderBy(desc(sessions.lastActiveAt)),
  ]);

  const user = userRows[0];
  if (!user) {
    throw new AuthError(404, "USER_NOT_FOUND", "Staff account not found.");
  }

  const caps = getAdminCapabilities(session);
  const permissions: string[] = [];
  if (session.role === "admin") permissions.push("SUPER_ADMIN");
  if (caps.canPublish) permissions.push("Publish Jobs");
  if (caps.canApproveRubric) permissions.push("Approve Rubrics");
  if (caps.canDecide) permissions.push("Hiring Decisions");
  if (caps.canViewCv) permissions.push("View CVs");
  if (caps.canExport) permissions.push("Export Data");
  if (caps.canUseIntelligence) permissions.push("AI Intelligence");
  if (caps.canViewAegis) permissions.push("AEGIS Security");
  if (session.allRequisitionsAccess) permissions.push("All Requisitions");

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      mfaRequired: user.mfaRequired,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
      recoveryCodesRemaining: user.role === "admin" ? user.recoveryHashes.length : null,
    },
    passkeys: passkeyRows.map((p) => ({
      id: p.id,
      label: p.label || "Security Passkey",
      transports: sanitizePasskeyTransports(p.transports),
      createdAt: p.createdAt.toISOString(),
      lastUsedAt: p.lastUsedAt?.toISOString() ?? null,
      isCurrentSessionKey: Boolean(session.passkeyId && p.id === session.passkeyId),
    })),
    activeSessions: sessionRows.map((s) => ({
      id: s.id,
      passkeyId: s.passkeyId,
      passkeyLabel: s.passkeyLabel || "Security Passkey",
      deviceLabel: describeDeviceFromUserAgent(s.userAgent, "Web Browser"),
      ipAddress: s.ipAddress,
      lastActiveAt: s.lastActiveAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      createdAt: s.createdAt.toISOString(),
      stepupElevated: Boolean(s.stepupVerifiedUntil && s.stepupVerifiedUntil > now),
      isCurrent: s.id === session.sessionId,
    })),
    permissions,
  };
}
