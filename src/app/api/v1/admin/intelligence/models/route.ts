import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaffRequest } from "@/lib/auth";
import { getClientIp, handleApiError, jsonOk } from "@/lib/http";
import { parseStrictJson } from "@/lib/security/input-guard";
import { listAiModels, updateAiModelConfig } from "@/services/ai-models-service";
import { requireStepUp } from "@/services/stepup-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireStaffRequest(req, {}, "intelligence:models:list");
    const includeDisabled =
      req.nextUrl.searchParams.get("includeDisabled") === "true" &&
      (session.role === "admin" || Boolean(session.canManageAiModels));
    const models = await listAiModels({ includeDisabled });
    return jsonOk({ models });
  } catch (err) {
    return handleApiError(err, req);
  }
}

const patchSchema = z
  .object({
    id: z.string().min(1).max(60),
    providerModelId: z.string().min(2).max(120).optional(),
    displayName: z.string().min(1).max(80).optional(),
    description: z.string().max(400).optional(),
    enabled: z.boolean().optional(),
    inputPricePer1mUsd: z.number().min(0).max(1000).optional(),
    outputPricePer1mUsd: z.number().min(0).max(1000).optional(),
    contextWindow: z.number().int().min(4096).max(2_000_000).optional(),
    maxOutputTokens: z.number().int().min(256).max(65_536).optional(),
  })
  .strict();

export async function PATCH(req: NextRequest) {
  const ip = getClientIp(req);
  try {
    const { session } = await requireStaffRequest(
      req,
      { requireManageAiModels: true },
      "intelligence:models:update"
    );
    await requireStepUp(session, "intelligence:models:update", ip);
    const parsed = await parseStrictJson(req, patchSchema);
    const model = await updateAiModelConfig({ ...parsed, actor: session });
    return jsonOk({ model });
  } catch (err) {
    return handleApiError(err, req);
  }
}
