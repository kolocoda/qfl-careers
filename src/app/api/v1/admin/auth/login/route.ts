import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { auditLog, users } from "@/db/schema";
import { buildSessionCookieOptions, createStaffSession } from "@/lib/auth";
import { newId, normaliseEmail, verifyPassword } from "@/lib/crypto";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const parsed = loginSchema.parse(await req.json());
    const email = normaliseEmail(parsed.email);

    const rl = checkRateLimit(`login:${ip}:${email}`, 12, 60_000);
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many sign-in attempts. Please wait a minute." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const db = await getDb();
    const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
    const user = rows[0];

    if (!user || !user.isActive || !verifyPassword(parsed.password, user.passwordHash)) {
      await db.insert(auditLog).values({
        id: newId("aud"),
        actorId: user?.id ?? null,
        actorRole: user?.role ?? "anonymous",
        action: "auth:login_failed",
        entityType: "user",
        entityId: user?.id ?? email,
        metadata: { reason: !user ? "unknown_user" : !user.isActive ? "disabled" : "bad_password" },
      });
      return jsonOk(
        { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } },
        401
      );
    }

    const { token, expiresAt } = await createStaffSession(user.id, true);

    await db.insert(auditLog).values({
      id: newId("aud"),
      actorId: user.id,
      actorRole: user.role,
      action: "auth:login_success",
      entityType: "user",
      entityId: user.id,
      metadata: {},
    });

    const res = NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          canPublish: user.role === "admin" || user.canPublish,
          canDecide: user.role === "admin" || user.canDecide,
          canExport: user.role === "admin" || user.canExport,
        },
      },
      { status: 200 }
    );
    res.cookies.set({ ...buildSessionCookieOptions(expiresAt), value: token });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

