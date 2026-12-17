import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import {
  getConversationWithMessages,
  updateConversationMeta,
} from "@/services/intelligence-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:conversation:get"
    );
    const data = await getConversationWithMessages(id, session);
    return jsonOk(data);
  } catch (err) {
    return handleApiError(err);
  }
}

const patchSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  modelId: z.string().min(1).max(60).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:conversation:update"
    );
    const parsed = patchSchema.parse(await req.json());
    const conversation = await updateConversationMeta(id, session, parsed);
    return jsonOk({ conversation });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { session } = await requireStaffRequest(
      req,
      { requireIntelligenceUse: true },
      "intelligence:conversation:delete"
    );
    await updateConversationMeta(id, session, { softDelete: true });
    return jsonOk({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
