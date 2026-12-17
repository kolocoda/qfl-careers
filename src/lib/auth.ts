import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { auditLog, requisitionAssignments, sessions, users } from "@/db/schema";
import { newId, randomToken, sha256 } from "./crypto";
import { getAppEnv, getAppOrigin } from "./env";

export const SESSION_COOKIE_NAME = "qfl_staff_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export type StaffRole = "admin" | "recruiter" | "hiring_manager" | "reviewer";

export interface StaffSession {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  role: StaffRole;
  canPublish: boolean;
  canDecide: boolean;
  canExport: boolean;
  canViewCv: boolean;
  canApproveRubric: boolean;
  allRequisitionsAccess: boolean;
  canUseIntelligence?: boolean;
  canViewAllIntelligence?: boolean;
  canManageAiModels?: boolean;
  canViewAllAiUsage?: boolean;
  mfaVerified: boolean;
}

export class AuthError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function createStaffSession(
  userId: string,
  mfaVerified = true
): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const db = await getDb();
  const token = randomToken(32);
  const tokenHash = sha256(token);
  const sessionId = newId("sess");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    id: sessionId,
    userId,
    tokenHash,
    mfaVerifiedAt: mfaVerified ? new Date() : null,
    expiresAt,
  });

  await db
    .update(users)
    .set({ lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, userId));

  return { token, sessionId, expiresAt };
}

export async function revokeSessionByToken(token: string): Promise<void> {
  const db = await getDb();
  const tokenHash = sha256(token);
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(eq(sessions.tokenHash, tokenHash));
}

export async function revokeAllSessionsForUser(userId: string): Promise<void> {
  const db = await getDb();
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

export async function resolveSessionFromToken(token: string | undefined): Promise<StaffSession | null> {
  if (!token) return null;
  const db = await getDb();
  const tokenHash = sha256(token);
  const now = new Date();

  const rows = await db
    .select({
      sessionId: sessions.id,
      mfaVerifiedAt: sessions.mfaVerifiedAt,
      userId: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      canPublish: users.canPublish,
      canDecide: users.canDecide,
      canExport: users.canExport,
      canViewCv: users.canViewCv,
      canApproveRubric: users.canApproveRubric,
      allRequisitionsAccess: users.allRequisitionsAccess,
      canUseIntelligence: users.canUseIntelligence,
      canViewAllIntelligence: users.canViewAllIntelligence,
      canManageAiModels: users.canManageAiModels,
      canViewAllAiUsage: users.canViewAllAiUsage,
      mfaRequired: users.mfaRequired,
      isActive: users.isActive,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now)
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive) return null;
  if (row.mfaRequired && !row.mfaVerifiedAt) return null;

  return {
    sessionId: row.sessionId,
    userId: row.userId,
    email: row.email,
    name: row.name,
    role: row.role as StaffRole,
    canPublish: row.role === "admin" || row.canPublish,
    canDecide: row.role === "admin" || row.canDecide,
    canExport: row.role === "admin" || row.canExport,
    canViewCv: row.role === "admin" || row.canViewCv,
    canApproveRubric: row.role === "admin" || row.canApproveRubric,
    allRequisitionsAccess: row.role === "admin" || row.allRequisitionsAccess,
    canUseIntelligence: row.role === "admin" || row.canUseIntelligence,
    canViewAllIntelligence: row.role === "admin" || row.canViewAllIntelligence,
    canManageAiModels: row.role === "admin" || row.canManageAiModels,
    canViewAllAiUsage: row.role === "admin" || row.canViewAllAiUsage,
    mfaVerified: Boolean(row.mfaVerifiedAt),
  };
}

export async function getServerStaffSession(): Promise<StaffSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return resolveSessionFromToken(token);
}

export function buildSessionCookieOptions(expiresAt: Date) {
  const env = getAppEnv();
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env === "production" || env === "preview",
    path: "/",
    expires: expiresAt,
  };
}

export function assertSameOriginIfBrowser(req: NextRequest): void {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    throw new AuthError(403, "CSRF_ORIGIN_MISMATCH", "Cross-site mutation blocked.");
  }

  const origin = req.headers.get("origin");
  if (!origin) return;

  const expectedOrigin = getAppOrigin();
  const requestOrigin = `${req.nextUrl.protocol}//${req.nextUrl.host}`;
  if (origin !== expectedOrigin && origin !== requestOrigin) {
    throw new AuthError(403, "CSRF_ORIGIN_MISMATCH", "Cross-origin mutation blocked.");
  }
}

export interface PermissionCheck {
  roles?: StaffRole[];
  requirePublish?: boolean;
  requireDecide?: boolean;
  requireExport?: boolean;
  requireViewCv?: boolean;
  requireApproveRubric?: boolean;
  requireIntelligenceUse?: boolean;
  requireIntelligenceViewAll?: boolean;
  requireManageAiModels?: boolean;
  requireUsageViewAll?: boolean;
  requisitionId?: string | null;
}

export async function recordAuthFailure(
  actorId: string | null,
  actorRole: string,
  action: string,
  entityId: string,
  reason: string
): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(auditLog).values({
      id: newId("aud"),
      actorId,
      actorRole,
      action: `auth_denied:${action}`,
      entityType: "authorization",
      entityId,
      metadata: { reason },
    });
  } catch {
    // never fail auth response because of audit insert
  }
}

export async function verifyPermission(
  session: StaffSession,
  check: PermissionCheck,
  actionName = "access"
): Promise<{ assignmentCvAllowed: boolean }> {
  if (check.roles && !check.roles.includes(session.role)) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "role_denied");
    throw new AuthError(403, "FORBIDDEN", "Your role does not permit this action.");
  }
  if (check.requirePublish && !session.canPublish) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "publish_denied");
    throw new AuthError(403, "FORBIDDEN", "Publishing permission is required.");
  }
  if (check.requireDecide && !session.canDecide) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "decision_denied");
    throw new AuthError(403, "FORBIDDEN", "Decision permission is required.");
  }
  if (check.requireExport && !session.canExport) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "export_denied");
    throw new AuthError(403, "FORBIDDEN", "Export permission is required.");
  }
  if (check.requireApproveRubric && !session.canApproveRubric) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "rubric_approve_denied");
    throw new AuthError(403, "FORBIDDEN", "Rubric approval permission is required.");
  }
  if (check.requireIntelligenceUse && session.role !== "admin" && session.canUseIntelligence === false) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "intelligence_use_denied");
    throw new AuthError(403, "FORBIDDEN", "Intelligence access permission is required.");
  }
  if (check.requireIntelligenceViewAll && session.role !== "admin" && !session.canViewAllIntelligence) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "intelligence_view_all_denied");
    throw new AuthError(403, "FORBIDDEN", "Super-admin permission is required to view all conversations.");
  }
  if (check.requireManageAiModels && session.role !== "admin" && !session.canManageAiModels) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "ai_models_manage_denied");
    throw new AuthError(403, "FORBIDDEN", "Admin permission is required to manage AI models and pricing.");
  }
  if (check.requireUsageViewAll && session.role !== "admin" && !session.canViewAllAiUsage) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "ai_usage_view_all_denied");
    throw new AuthError(403, "FORBIDDEN", "Permission is required to view organisation-wide AI usage.");
  }

  let assignmentCvAllowed = session.canViewCv;

  // Fail closed whenever a caller scopes to a resource (including requisitionId === null for POS interest)
  if ("requisitionId" in check && check.requisitionId !== undefined) {
    if (!session.allRequisitionsAccess) {
      if (check.requisitionId === null) {
        await recordAuthFailure(session.userId, session.role, actionName, "unlinked_interest", "interest_scope_denied");
        throw new AuthError(403, "FORBIDDEN", "You do not have access to unlinked or POS interest records.");
      }
      const db = await getDb();
      const rows = await db
        .select()
        .from(requisitionAssignments)
        .where(
          and(
            eq(requisitionAssignments.userId, session.userId),
            eq(requisitionAssignments.requisitionId, check.requisitionId)
          )
        )
        .limit(1);
      if (rows.length === 0) {
        await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId, "requisition_unassigned");
        throw new AuthError(403, "FORBIDDEN", "You are not assigned to this requisition.");
      }
      assignmentCvAllowed = session.canViewCv && rows[0].canViewCv;
    }
  }

  if (check.requireViewCv && !assignmentCvAllowed) {
    await recordAuthFailure(session.userId, session.role, actionName, check.requisitionId || "global", "cv_access_denied");
    throw new AuthError(403, "FORBIDDEN", "CV access is restricted for your assignment.");
  }

  return { assignmentCvAllowed };
}

export async function requireStaffRequest(
  req: NextRequest,
  check: PermissionCheck = {},
  actionName = "api"
): Promise<{ session: StaffSession; assignmentCvAllowed: boolean }> {
  assertSameOriginIfBrowser(req);
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const authHeader = req.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : undefined;

  const session = await resolveSessionFromToken(cookieToken || bearerToken);
  if (!session) {
    await recordAuthFailure(null, "anonymous", actionName, check.requisitionId || "global", "unauthenticated");
    throw new AuthError(401, "UNAUTHORIZED", "Authentication required.");
  }

  const { assignmentCvAllowed } = await verifyPermission(session, check, actionName);
  return { session, assignmentCvAllowed };
}

/**
 * Returns null if the user has recruitment-wide access (admin or allRequisitionsAccess),
 * otherwise returns the exact list of assigned requisition IDs.
 */
export async function getScopedRequisitionIds(session: StaffSession): Promise<string[] | null> {
  if (session.allRequisitionsAccess) return null;
  const db = await getDb();
  const rows = await db
    .select({ requisitionId: requisitionAssignments.requisitionId })
    .from(requisitionAssignments)
    .where(eq(requisitionAssignments.userId, session.userId));
  return rows.map((r) => r.requisitionId);
}
