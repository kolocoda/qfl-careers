import { NextRequest } from "next/server";
import {
  AuthError,
  buildSessionCookieOptions,
  refreshStaffSession,
  requireStaffRequest,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkStaffOrigin } from "@/lib/passkey-origin";
import { checkRateLimitAsync } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    checkStaffOrigin(req);
    const { session } = await requireStaffRequest(req, {}, "auth:refresh", { touchLastActive: false });
    const rl = await checkRateLimitAsync(`refresh:${session.sessionId}`, 12, 60_000, {
      ip: getClientIp(req),
      path: req.nextUrl.pathname,
      method: "POST",
      userId: session.userId,
    });
    if (!rl.allowed) {
      throw new AuthError(429, "RATE_LIMITED", "Too many session refresh requests. Wait a moment and try again.");
    }
    const { timing, expiresAt } = await refreshStaffSession(session.sessionId, session.userId);
    const res = jsonOk({ session: timing }, 200, { "Cache-Control": "no-store" });
    const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (cookieToken) {
      res.cookies.set({
        ...buildSessionCookieOptions(expiresAt),
        value: cookieToken,
      });
    }
    return res;
  } catch (err) {
    return handleApiError(err, req);
  }
}
