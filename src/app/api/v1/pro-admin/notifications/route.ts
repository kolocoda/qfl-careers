import { NextRequest } from "next/server";
import { z } from "zod";
import { AuthError, requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { checkStaffOrigin } from "@/lib/passkey-origin";
import { checkRateLimitAsync } from "@/lib/rate-limit";
import { parseStrictJson, parseStrictQuery } from "@/lib/security/input-guard";
import {
  listStaffNotifications,
  markAllNotificationsRead,
  markNotificationsRead,
} from "@/services/notifications-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z
  .object({
    category: z.enum(["all", "applicant", "job", "security"]).optional(),
    unreadOnly: z.enum(["true", "false"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

const actionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("mark_read"),
      keys: z.array(z.string().regex(/^(app|job|inc):[a-zA-Z0-9_-]{3,80}$/)).min(1).max(50),
    })
    .strict(),
  z.object({ action: z.literal("mark_all_read") }).strict(),
]);

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "notifications:list");
    const rl = await checkRateLimitAsync(`notifications:get:${session.userId}`, 60, 60_000, {
      ip: getClientIp(req),
      path: req.nextUrl.pathname,
      method: "GET",
      userId: session.userId,
    });
    if (!rl.allowed) {
      throw new AuthError(429, "RATE_LIMITED", "Too many notification requests.");
    }
    const query = parseStrictQuery(req, querySchema);
    const data = await listStaffNotifications(session, {
      category: query.category ?? "all",
      unreadOnly: query.unreadOnly === "true",
      limit: query.limit,
    });
    return jsonOk(data, 200, { "Cache-Control": "no-store" });
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function POST(req: NextRequest) {
  try {
    checkStaffOrigin(req);
    const { session } = await requireStaffRequest(req, {}, "notifications:update");
    const body = await parseStrictJson(req, actionSchema, { maxBytes: 16 * 1024 });
    const unreadCount =
      body.action === "mark_all_read"
        ? await markAllNotificationsRead(session)
        : await markNotificationsRead(session, body.keys);
    return jsonOk({ unreadCount }, 200, { "Cache-Control": "no-store" });
  } catch (err) {
    return handleApiError(err, req);
  }
}
