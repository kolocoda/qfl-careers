import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictQuery } from "@/lib/security/input-guard";
import {
  executeUniversalSearch,
  saveRecentSearch,
  type SearchGroupType,
} from "@/services/search-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_TYPES = new Set<SearchGroupType>([
  "quick_menu",
  "applicants",
  "cvs",
  "jobs",
  "catalogue",
  "pos_interest",
]);

const searchQuerySchema = z
  .object({
    q: z.string().max(160).optional(),
    types: z.string().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
    cursor: z.coerce.number().int().min(0).max(5000).optional(),
    sort: z.enum(["relevance", "recency"]).optional(),
    status: z.string().max(40).optional(),
    department: z.string().max(120).optional(),
    from: z.string().max(40).optional(),
    to: z.string().max(40).optional(),
    saveHistory: z.enum(["true", "false"]).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "search:query");
    const ip = getClientIp(req);

    // Per-user search rate limit (60 requests/min)
    const rl = checkRateLimit(`search:${session.userId}`, 60, 60_000, {
      ip,
      userId: session.userId,
      path: req.nextUrl.pathname,
      method: "GET",
    });
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many search requests. Please wait a moment." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const parsed = parseStrictQuery(req, searchQuerySchema);
    const q = parsed.q || "";
    const typesParam = parsed.types || "";
    const types = typesParam
      .split(",")
      .map((t) => t.trim() as SearchGroupType)
      .filter((t) => ALLOWED_TYPES.has(t));

    const data = await executeUniversalSearch(session, {
      q,
      types: types.length > 0 ? types : undefined,
      limitPerGroup: parsed.limit ?? 5,
      cursor: parsed.cursor ?? 0,
      sort: parsed.sort ?? "relevance",
      status: parsed.status || undefined,
      department: parsed.department || undefined,
      from: parsed.from || undefined,
      to: parsed.to || undefined,
    });

    if (parsed.saveHistory === "true" && data.query.length >= 2) {
      const filters: Record<string, string> = {};
      if (typesParam) filters.types = typesParam;
      if (parsed.status) filters.status = parsed.status;
      if (parsed.department) filters.department = parsed.department;
      await saveRecentSearch(session.userId, data.query, filters);
    }

    return jsonOk(data);
  } catch (err) {
    return handleApiError(err, req);
  }
}
