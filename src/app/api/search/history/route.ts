import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import {
  deleteRecentSearch,
  listRecentSearches,
  saveRecentSearch,
} from "@/services/search-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "search:history:list");
    const items = await listRecentSearches(session.userId);
    return jsonOk({ items });
  } catch (err) {
    return handleApiError(err, req);
  }
}

const postSchema = z.object({
  query: z.string().min(2).max(140),
  filters: z.record(z.string(), z.string()).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "search:history:save");
    const parsed = await parseStrictJson(req, postSchema);
    await saveRecentSearch(session.userId, parsed.query, parsed.filters || {});
    const items = await listRecentSearches(session.userId);
    return jsonOk({ items }, 201);
  } catch (err) {
    return handleApiError(err, req);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "search:history:delete");
    const id = req.nextUrl.searchParams.get("id") || undefined;
    await deleteRecentSearch(session.userId, id);
    const items = await listRecentSearches(session.userId);
    return jsonOk({ items });
  } catch (err) {
    return handleApiError(err, req);
  }
}
