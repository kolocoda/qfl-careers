import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import { createConversation, listConversations } from "@/services/intelligence-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:conversations:list"
    );
    const sp = req.nextUrl.searchParams;
    const conversations = await listConversations(session, {
      includeAllUsers: sp.get("all") === "true",
      includeArchived: sp.get("archived") === "true",
      q: sp.get("q") || undefined,
    });
    return jsonOk({ conversations });
  } catch (err) {
    return handleApiError(err, req);
  }
}

const createSchema = z.object({
  modelId: z.string().min(1).max(60).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:conversations:create"
    );
    const parsed = await parseStrictJson(req, createSchema);
    const conversation = await createConversation(session, parsed.modelId);
    return jsonOk({ conversation }, 201);
  } catch (err) {
    return handleApiError(err, req);
  }
}
