import { NextRequest } from "next/server";
import { requireStaffRequest } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { handleApiError, jsonOk } from "@/lib/http";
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

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "search:query");

    // Per-user search rate limit (60 requests/min)
    const rl = checkRateLimit(`search:${session.userId}`, 60, 60_000);
    if (!rl.allowed) {
      return jsonOk(
        { error: { code: "RATE_LIMITED", message: "Too many search requests. Please wait a moment." } },
        429,
        { "Retry-After": String(rl.retryAfterSeconds) }
      );
    }

    const sp = req.nextUrl.searchParams;
    const q = sp.get("q") || "";
    const typesParam = sp.get("types") || "";
    const types = typesParam
      .split(",")
      .map((t) => t.trim() as SearchGroupType)
      .filter((t) => ALLOWED_TYPES.has(t));

    const limit = sp.get("limit") ? Number(sp.get("limit")) : 5;
    const cursor = sp.get("cursor") ? Number(sp.get("cursor")) : 0;
    const sort = sp.get("sort") === "recency" ? "recency" : "relevance";
    const status = sp.get("status") || undefined;
    const department = sp.get("department") || undefined;
    const from = sp.get("from") || undefined;
    const to = sp.get("to") || undefined;
    const saveHistory = sp.get("saveHistory") === "true";

    const data = await executeUniversalSearch(session, {
      q,
      types: types.length > 0 ? types : undefined,
      limitPerGroup: Number.isFinite(limit) ? limit : 5,
      cursor: Number.isFinite(cursor) ? cursor : 0,
      sort,
      status,
      department,
      from,
      to,
    });

    if (saveHistory && data.query.length >= 2) {
      const filters: Record<string, string> = {};
      if (typesParam) filters.types = typesParam;
      if (status) filters.status = status;
      if (department) filters.department = department;
      await saveRecentSearch(session.userId, data.query, filters);
    }

    return jsonOk(data);
  } catch (err) {
    return handleApiError(err);
  }
}
