import { asc, eq } from "drizzle-orm";
import { getDb, withTransaction } from "@/db/client";
import { aiModels, auditLog, systemSettings } from "@/db/schema";
import { verifyPermission, type StaffSession } from "@/lib/auth";
import { newId } from "@/lib/crypto";
import { getAiConversationRetentionDays } from "@/lib/env";
import { DomainError } from "@/services/jobs-service";

export type AiModelRecord = typeof aiModels.$inferSelect;

export async function listAiModels(options?: { includeDisabled?: boolean }): Promise<AiModelRecord[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(aiModels)
    .orderBy(asc(aiModels.sortOrder), asc(aiModels.displayName));
  if (options?.includeDisabled) return rows;
  return rows.filter((m) => m.enabled);
}

export async function getAiModelById(modelId: string): Promise<AiModelRecord | null> {
  const db = await getDb();
  const rows = await db.select().from(aiModels).where(eq(aiModels.id, modelId)).limit(1);
  return rows[0] ?? null;
}

export async function getDefaultEnabledModel(): Promise<AiModelRecord> {
  const models = await listAiModels({ includeDisabled: false });
  const preferred = models.find((m) => m.id === "sol") || models[0];
  if (!preferred) {
    throw new DomainError(503, "NO_AI_MODELS_ENABLED", "No AI models are currently enabled by an administrator.");
  }
  return preferred;
}

export async function getTitleGenerationModel(): Promise<AiModelRecord | null> {
  const models = await listAiModels({ includeDisabled: false });
  return models.find((m) => m.isTitleModel) || models.find((m) => m.id === "luna") || models[0] || null;
}

export async function updateAiModelConfig(input: {
  id: string;
  providerModelId?: string;
  displayName?: string;
  description?: string;
  enabled?: boolean;
  inputPricePer1mUsd?: number;
  outputPricePer1mUsd?: number;
  contextWindow?: number;
  maxOutputTokens?: number;
  actor: StaffSession;
}): Promise<AiModelRecord> {
  await verifyPermission(input.actor, { requireManageAiModels: true }, "ai_models:update");

  const existing = await getAiModelById(input.id);
  if (!existing) {
    throw new DomainError(404, "MODEL_NOT_FOUND", `AI model "${input.id}" was not found.`);
  }

  const nextProviderId = input.providerModelId?.trim() || existing.providerModelId;
  const nextDisplayName = input.displayName?.trim() || existing.displayName;
  const nextInputPrice =
    input.inputPricePer1mUsd !== undefined ? Math.max(0, input.inputPricePer1mUsd) : existing.inputPricePer1mUsd;
  const nextOutputPrice =
    input.outputPricePer1mUsd !== undefined ? Math.max(0, input.outputPricePer1mUsd) : existing.outputPricePer1mUsd;
  const nextContext =
    input.contextWindow !== undefined ? Math.max(4096, Math.round(input.contextWindow)) : existing.contextWindow;
  const nextMaxOut =
    input.maxOutputTokens !== undefined ? Math.max(256, Math.round(input.maxOutputTokens)) : existing.maxOutputTokens;

  await withTransaction(async (tx) => {
    await tx
      .update(aiModels)
      .set({
        providerModelId: nextProviderId,
        displayName: nextDisplayName,
        description: input.description !== undefined ? input.description.trim() : existing.description,
        enabled: input.enabled !== undefined ? input.enabled : existing.enabled,
        inputPricePer1mUsd: nextInputPrice,
        outputPricePer1mUsd: nextOutputPrice,
        contextWindow: nextContext,
        maxOutputTokens: nextMaxOut,
        updatedBy: input.actor.userId,
        updatedAt: new Date(),
      })
      .where(eq(aiModels.id, input.id));

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "ai_model:update",
      entityType: "ai_model",
      entityId: input.id,
      metadata: {
        providerModelId: nextProviderId,
        enabled: input.enabled ?? existing.enabled,
        inputPricePer1mUsd: nextInputPrice,
        outputPricePer1mUsd: nextOutputPrice,
      },
    });
  });

  const updated = await getAiModelById(input.id);
  return updated!;
}

export async function getAiPrivacyAndRetentionSettings(): Promise<{
  allowPiiToOpenAi: boolean;
  conversationRetentionDays: number;
  insightsSchedule: "off" | "daily" | "weekly";
}> {
  const db = await getDb();
  const rows = await db.select().from(systemSettings);
  const byKey = new Map(rows.map((r) => [r.key, r.value]));

  const piiVal = byKey.get("ai_allow_pii_to_openai");
  const allowPiiToOpenAi =
    piiVal === true || (typeof piiVal === "string" && piiVal === "true") || process.env.AI_ALLOW_PII_TO_OPENAI === "true";

  const retVal = Number(byKey.get("ai_conversation_retention_days"));
  const conversationRetentionDays =
    Number.isFinite(retVal) && retVal >= 7 ? Math.round(retVal) : getAiConversationRetentionDays();

  const schedVal = String(byKey.get("ai_insights_schedule") || "daily");
  const insightsSchedule =
    schedVal === "off" || schedVal === "weekly" ? schedVal : "daily";

  return { allowPiiToOpenAi, conversationRetentionDays, insightsSchedule };
}
