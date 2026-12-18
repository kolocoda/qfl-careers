import { NextRequest, NextResponse } from "next/server";
import {
  assertSameOriginIfBrowser,
  buildSessionCookieOptions,
  revokeSessionByToken,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { handleApiError } from "@/lib/http";
import { buildCsrfCookieOptions } from "@/lib/security/csrf";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    assertSameOriginIfBrowser(req);
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (token) {
      await revokeSessionByToken(token);
    }
    const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    res.cookies.set({
      ...buildSessionCookieOptions(new Date(0)),
      value: "",
      maxAge: 0,
    });
    res.cookies.set({
      ...buildCsrfCookieOptions(),
      value: "",
      maxAge: 0,
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
