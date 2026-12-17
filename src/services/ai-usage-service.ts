import { desc, eq } from "drizzle-orm";
import { getDb, rawQuery, withTransaction } from "@/db/client";
import { aiConversations, aiUsageEvents, aiUserLimits, auditLog, users } from "@/db/schema";
import { verifyPermission, type StaffSession } from "@/lib/auth";
import { newId } from "@/lib/crypto";
import { escapeCsvCell } from "@/lib/documents";
import { isAiLimitsEnforced } from "@/lib/env";
import type { AiModelRecord } from "./ai-models-service";

export type AiUsageFeature = "chat" | "report" | "insight" | "title" | "search_assist";
export type AiUsageStatus = "success" | "error" | "aborted";

export function computeUsageCostUsd(
  model: Pick<AiModelRecord, "inputPricePer1mUsd" | "outputPricePer1mUsd">,
  promptTokens: number,
  completionTokens: number
): { inputCostUsd: number; outputCostUsd: number; totalCostUsd: number } {
  const safePrompt = Math.max(0, promptTokens);
  const safeCompletion = Math.max(0, completionTokens);
  const inputCostUsd = Number(((safePrompt / 1_000_000) * model.inputPricePer1mUsd).toFixed(8));
  const outputCostUsd = Number(((safeCompletion / 1_000_000) * model.outputPricePer1mUsd).toFixed(8));
  const totalCostUsd = Number((inputCostUsd + outputCostUsd).toFixed(8));
  return { inputCostUsd, outputCostUsd, totalCostUsd };
}

/**
 * Append-only, transactional usage ledger writer (Phase 3.1).
 * Cost is calculated from the ai_models price table AT THE TIME OF THE CALL and stored immutably.
 * Never fails silently — logs loudly and rethrows if persistence fails.
 */
export async function recordAiUsageEvent(input: {
  userId: string;
  conversationId?: string | null;
  messageId?: string | null;
  feature: AiUsageFeature;
  model: Pick<AiModelRecord, "id" | "providerModelId" | "inputPricePer1mUsd" | "outputPricePer1mUsd">;
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
  openaiRequestId?: string | null;
  status: AiUsageStatus;
  latencyMs: number;
}) {
  const promptTokens = Math.max(0, Math.round(input.promptTokens));
  const completionTokens = Math.max(0, Math.round(input.completionTokens));
  const cachedTokens = Math.max(0, Math.round(input.cachedTokens ?? 0));
  const totalTokens = promptTokens + completionTokens;
  const costs = computeUsageCostUsd(input.model, promptTokens, completionTokens);
  const id = newId("aiu");

  try {
    await withTransaction(async (tx) => {
      await tx.insert(aiUsageEvents).values({
        id,
        userId: input.userId,
        conversationId: input.conversationId ?? null,
        messageId: input.messageId ?? null,
        feature: input.feature,
        modelId: input.model.id,
        providerModelId: input.model.providerModelId,
        promptTokens,
        completionTokens,
        cachedTokens,
        totalTokens,
        inputCostUsd: costs.inputCostUsd,
        outputCostUsd: costs.outputCostUsd,
        totalCostUsd: costs.totalCostUsd,
        openaiRequestId: input.openaiRequestId ?? null,
        status: input.status,
        latencyMs: Math.max(0, Math.round(input.latencyMs)),
      });
    });

    return {
      id,
      promptTokens,
      completionTokens,
      cachedTokens,
      totalTokens,
      ...costs,
    };
  } catch (err) {
    console.error("[CRITICAL][AI_USAGE_LEDGER_WRITE_FAILED]", {
      userId: input.userId,
      feature: input.feature,
      modelId: input.model.id,
      totalTokens,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export interface UsageAllowanceResult {
  allowed: boolean;
  enforced: boolean;
  reason?: string;
  warningLevel: "none" | "80_percent" | "100_percent";
  warningMessage?: string;
  usedDailyTokens: number;
  usedMonthlyTokens: number;
  usedMonthlyCostUsd: number;
  limits: {
    isEnabled: boolean;
    dailyTokenLimit: number | null;
    monthlyTokenLimit: number | null;
    monthlyCostLimitUsd: number | null;
    allowedModels: string[] | null;
  };
  remaining: {
    dailyTokens: number | null;
    monthlyTokens: number | null;
    monthlyCostUsd: number | null;
  };
}

/**
 * Single quota-check hook called BEFORE every OpenAI request (Phase 3.3).
 * Always reads limits and computes remaining allowance & warning thresholds (80% / 100%).
 * Only blocks when AI_ENFORCE_LIMITS=true.
 */
export async function checkUsageAllowance(
  userId: string,
  estimatedTokens: number,
  modelId?: string
): Promise<UsageAllowanceResult> {
  const db = await getDb();
  const enforced = isAiLimitsEnforced();

  const [limitRows, dailyRows, monthlyRows] = await Promise.all([
    db.select().from(aiUserLimits).where(eq(aiUserLimits.userId, userId)).limit(1),
    rawQuery<{ tokens: string }>(
      `SELECT COALESCE(SUM(total_tokens), 0)::text AS tokens
       FROM ai_usage_events
       WHERE user_id = $1 AND created_at >= date_trunc('day', NOW())`,
      [userId]
    ),
    rawQuery<{ tokens: string; cost: string }>(
      `SELECT COALESCE(SUM(total_tokens), 0)::text AS tokens,
              COALESCE(SUM(total_cost_usd), 0)::text AS cost
       FROM ai_usage_events
       WHERE user_id = $1 AND created_at >= date_trunc('month', NOW())`,
      [userId]
    ),
  ]);

  const limitRow = limitRows[0];
  const usedDailyTokens = Number(dailyRows[0]?.tokens ?? 0);
  const usedMonthlyTokens = Number(monthlyRows[0]?.tokens ?? 0);
  const usedMonthlyCostUsd = Number(monthlyRows[0]?.cost ?? 0);

  const limits = {
    isEnabled: limitRow ? limitRow.isEnabled : true,
    dailyTokenLimit: limitRow?.dailyTokenLimit ?? null,
    monthlyTokenLimit: limitRow?.monthlyTokenLimit ?? null,
    monthlyCostLimitUsd: limitRow?.monthlyCostLimitUsd ?? null,
    allowedModels: limitRow?.allowedModelsJson ?? null,
  };

  const remaining = {
    dailyTokens:
      limits.dailyTokenLimit !== null ? Math.max(0, limits.dailyTokenLimit - usedDailyTokens) : null,
    monthlyTokens:
      limits.monthlyTokenLimit !== null
        ? Math.max(0, limits.monthlyTokenLimit - usedMonthlyTokens)
        : null,
    monthlyCostUsd:
      limits.monthlyCostLimitUsd !== null
        ? Math.max(0, Number((limits.monthlyCostLimitUsd - usedMonthlyCostUsd).toFixed(6)))
        : null,
  };

  let warningLevel: "none" | "80_percent" | "100_percent" = "none";
  let warningMessage: string | undefined;
  let violationReason: string | undefined;

  if (!limits.isEnabled) {
    violationReason = "AI Intelligence access is currently disabled for your account.";
    warningLevel = "100_percent";
  } else if (modelId && limits.allowedModels && limits.allowedModels.length > 0 && !limits.allowedModels.includes(modelId)) {
    violationReason = `Model "${modelId}" is not enabled in your account's allowed models list.`;
    warningLevel = "100_percent";
  } else {
    const checks: Array<{ label: string; used: number; projected: number; cap: number }> = [];
    if (limits.dailyTokenLimit !== null && limits.dailyTokenLimit > 0) {
      checks.push({
        label: "daily token quota",
        used: usedDailyTokens,
        projected: usedDailyTokens + Math.max(0, estimatedTokens),
        cap: limits.dailyTokenLimit,
      });
    }
    if (limits.monthlyTokenLimit !== null && limits.monthlyTokenLimit > 0) {
      checks.push({
        label: "monthly token quota",
        used: usedMonthlyTokens,
        projected: usedMonthlyTokens + Math.max(0, estimatedTokens),
        cap: limits.monthlyTokenLimit,
      });
    }
    if (limits.monthlyCostLimitUsd !== null && limits.monthlyCostLimitUsd > 0) {
      checks.push({
        label: "monthly spend limit",
        used: usedMonthlyCostUsd,
        projected: usedMonthlyCostUsd,
        cap: limits.monthlyCostLimitUsd,
      });
    }

    for (const c of checks) {
      if (c.used >= c.cap || c.projected > c.cap) {
        warningLevel = "100_percent";
        violationReason = `You have reached 100% of your ${c.label}. Contact an administrator to increase your allowance.`;
        warningMessage = violationReason;
        break;
      }
      if (c.used / c.cap >= 0.8) {
        warningLevel = "80_percent";
        warningMessage = `Heads up: you have used over 80% of your ${c.label}.`;
      }
    }
  }

  const allowed = enforced ? !violationReason : true;
  return {
    allowed,
    enforced,
    reason: allowed ? undefined : violationReason,
    warningLevel,
    warningMessage,
    usedDailyTokens,
    usedMonthlyTokens,
    usedMonthlyCostUsd,
    limits,
    remaining,
  };
}

export async function getUserMonthlyUsageSummary(userId: string) {
  const [monthlyRows, allTimeRows, allowance] = await Promise.all([
    rawQuery<{ tokens: string; cost: string; calls: string }>(
      `SELECT COALESCE(SUM(total_tokens), 0)::text AS tokens,
              COALESCE(SUM(total_cost_usd), 0)::text AS cost,
              COUNT(*)::text AS calls
       FROM ai_usage_events
       WHERE user_id = $1 AND created_at >= date_trunc('month', NOW())`,
      [userId]
    ),
    rawQuery<{ tokens: string; cost: string }>(
      `SELECT COALESCE(SUM(total_tokens), 0)::text AS tokens,
              COALESCE(SUM(total_cost_usd), 0)::text AS cost
       FROM ai_usage_events
       WHERE user_id = $1`,
      [userId]
    ),
    checkUsageAllowance(userId, 0),
  ]);

  return {
    monthlyTokens: Number(monthlyRows[0]?.tokens ?? 0),
    monthlyCostUsd: Number(Number(monthlyRows[0]?.cost ?? 0).toFixed(4)),
    monthlyCalls: Number(monthlyRows[0]?.calls ?? 0),
    allTimeTokens: Number(allTimeRows[0]?.tokens ?? 0),
    allTimeCostUsd: Number(Number(allTimeRows[0]?.cost ?? 0).toFixed(4)),
    allowance,
  };
}

export async function getAdminAiUsageDashboard(session: StaffSession) {
  await verifyPermission(session, { requireUsageViewAll: true }, "ai_usage:dashboard");

  const [windowRows, byUserRows, byModelRows, byFeatureRows, dailyTrendRows, topConvRows] =
    await Promise.all([
      rawQuery<{
        today_cost: string;
        today_tokens: string;
        d7_cost: string;
        d7_tokens: string;
        d30_cost: string;
        d30_tokens: string;
        all_cost: string;
        all_tokens: string;
        all_calls: string;
      }>(`
        SELECT
          COALESCE(SUM(CASE WHEN created_at >= date_trunc('day', NOW()) THEN total_cost_usd ELSE 0 END), 0)::text AS today_cost,
          COALESCE(SUM(CASE WHEN created_at >= date_trunc('day', NOW()) THEN total_tokens ELSE 0 END), 0)::text AS today_tokens,
          COALESCE(SUM(CASE WHEN created_at >= NOW() - INTERVAL '7 days' THEN total_cost_usd ELSE 0 END), 0)::text AS d7_cost,
          COALESCE(SUM(CASE WHEN created_at >= NOW() - INTERVAL '7 days' THEN total_tokens ELSE 0 END), 0)::text AS d7_tokens,
          COALESCE(SUM(CASE WHEN created_at >= NOW() - INTERVAL '30 days' THEN total_cost_usd ELSE 0 END), 0)::text AS d30_cost,
          COALESCE(SUM(CASE WHEN created_at >= NOW() - INTERVAL '30 days' THEN total_tokens ELSE 0 END), 0)::text AS d30_tokens,
          COALESCE(SUM(total_cost_usd), 0)::text AS all_cost,
          COALESCE(SUM(total_tokens), 0)::text AS all_tokens,
          COUNT(*)::text AS all_calls
        FROM ai_usage_events
      `),
      rawQuery<{
        user_id: string;
        name: string;
        email: string;
        role: string;
        total_tokens: string;
        total_cost: string;
        calls: string;
        last_active: string | null;
      }>(`
        SELECT
          u.id AS user_id, u.name, u.email, u.role,
          COALESCE(SUM(e.total_tokens), 0)::text AS total_tokens,
          COALESCE(SUM(e.total_cost_usd), 0)::text AS total_cost,
          COUNT(e.id)::text AS calls,
          MAX(e.created_at)::text AS last_active
        FROM users u
        LEFT JOIN ai_usage_events e ON e.user_id = u.id
        GROUP BY u.id, u.name, u.email, u.role
        ORDER BY COALESCE(SUM(e.total_cost_usd), 0) DESC, u.name ASC
      `),
      rawQuery<{ model_id: string; tokens: string; cost: string; calls: string }>(`
        SELECT model_id,
               COALESCE(SUM(total_tokens), 0)::text AS tokens,
               COALESCE(SUM(total_cost_usd), 0)::text AS cost,
               COUNT(*)::text AS calls
        FROM ai_usage_events
        GROUP BY model_id
        ORDER BY COALESCE(SUM(total_cost_usd), 0) DESC
      `),
      rawQuery<{ feature: string; tokens: string; cost: string; calls: string }>(`
        SELECT feature,
               COALESCE(SUM(total_tokens), 0)::text AS tokens,
               COALESCE(SUM(total_cost_usd), 0)::text AS cost,
               COUNT(*)::text AS calls
        FROM ai_usage_events
        GROUP BY feature
        ORDER BY COALESCE(SUM(total_cost_usd), 0) DESC
      `),
      rawQuery<{ day: string; tokens: string; cost: string }>(`
        SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
               COALESCE(SUM(total_tokens), 0)::text AS tokens,
               COALESCE(SUM(total_cost_usd), 0)::text AS cost
        FROM ai_usage_events
        WHERE created_at >= NOW() - INTERVAL '30 days'
        GROUP BY 1
        ORDER BY 1 ASC
      `),
      rawQuery<{
        conversation_id: string;
        title: string;
        user_name: string;
        tokens: string;
        cost: string;
      }>(`
        SELECT
          e.conversation_id,
          COALESCE(c.title, 'Untitled conversation') AS title,
          COALESCE(u.name, 'Staff') AS user_name,
          COALESCE(SUM(e.total_tokens), 0)::text AS tokens,
          COALESCE(SUM(e.total_cost_usd), 0)::text AS cost
        FROM ai_usage_events e
        INNER JOIN ai_conversations c ON c.id = e.conversation_id
        LEFT JOIN users u ON u.id = c.user_id
        WHERE e.conversation_id IS NOT NULL
        GROUP BY e.conversation_id, c.title, u.name
        ORDER BY COALESCE(SUM(e.total_cost_usd), 0) DESC
        LIMIT 10
      `),
    ]);

  const w = windowRows[0];
  return {
    enforceLimits: isAiLimitsEnforced(),
    totals: {
      todayCostUsd: Number(Number(w?.today_cost ?? 0).toFixed(4)),
      todayTokens: Number(w?.today_tokens ?? 0),
      last7dCostUsd: Number(Number(w?.d7_cost ?? 0).toFixed(4)),
      last7dTokens: Number(w?.d7_tokens ?? 0),
      last30dCostUsd: Number(Number(w?.d30_cost ?? 0).toFixed(4)),
      last30dTokens: Number(w?.d30_tokens ?? 0),
      allTimeCostUsd: Number(Number(w?.all_cost ?? 0).toFixed(4)),
      allTimeTokens: Number(w?.all_tokens ?? 0),
      allTimeCalls: Number(w?.all_calls ?? 0),
    },
    byUser: byUserRows.map((r) => ({
      userId: r.user_id,
      name: r.name,
      email: r.email,
      role: r.role,
      totalTokens: Number(r.total_tokens),
      totalCostUsd: Number(Number(r.total_cost).toFixed(4)),
      calls: Number(r.calls),
      lastActive: r.last_active,
    })),
    byModel: byModelRows.map((r) => ({
      modelId: r.model_id,
      tokens: Number(r.tokens),
      costUsd: Number(Number(r.cost).toFixed(4)),
      calls: Number(r.calls),
    })),
    byFeature: byFeatureRows.map((r) => ({
      feature: r.feature,
      tokens: Number(r.tokens),
      costUsd: Number(Number(r.cost).toFixed(4)),
      calls: Number(r.calls),
    })),
    dailyTrend: dailyTrendRows.map((r) => ({
      day: r.day,
      tokens: Number(r.tokens),
      costUsd: Number(Number(r.cost).toFixed(4)),
    })),
    topConversations: topConvRows.map((r) => ({
      conversationId: r.conversation_id,
      title: r.title,
      userName: r.user_name,
      tokens: Number(r.tokens),
      costUsd: Number(Number(r.cost).toFixed(4)),
    })),
  };
}

export async function exportAiUsageCsv(session: StaffSession): Promise<string> {
  await verifyPermission(session, { requireUsageViewAll: true }, "ai_usage:export");
  const db = await getDb();
  const rows = await db
    .select({
      event: aiUsageEvents,
      userName: users.name,
      userEmail: users.email,
      convTitle: aiConversations.title,
    })
    .from(aiUsageEvents)
    .leftJoin(users, eq(aiUsageEvents.userId, users.id))
    .leftJoin(aiConversations, eq(aiUsageEvents.conversationId, aiConversations.id))
    .orderBy(desc(aiUsageEvents.createdAt))
    .limit(5000);

  const headers = [
    "Event ID",
    "Timestamp UTC",
    "User Name",
    "User Email",
    "Feature",
    "Model",
    "Provider Model",
    "Conversation",
    "Prompt Tokens",
    "Completion Tokens",
    "Cached Tokens",
    "Total Tokens",
    "Input Cost USD",
    "Output Cost USD",
    "Total Cost USD",
    "Status",
    "Latency ms",
    "OpenAI Request ID",
  ];

  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map(({ event, userName, userEmail, convTitle }) =>
      [
        event.id,
        event.createdAt.toISOString(),
        userName || "",
        userEmail || "",
        event.feature,
        event.modelId,
        event.providerModelId,
        convTitle || "",
        event.promptTokens,
        event.completionTokens,
        event.cachedTokens,
        event.totalTokens,
        event.inputCostUsd.toFixed(6),
        event.outputCostUsd.toFixed(6),
        event.totalCostUsd.toFixed(6),
        event.status,
        event.latencyMs,
        event.openaiRequestId || "",
      ]
        .map(escapeCsvCell)
        .join(",")
    ),
  ];

  return lines.join("\r\n");
}

export async function upsertAiUserLimit(input: {
  userId: string;
  monthlyTokenLimit: number | null;
  monthlyCostLimitUsd: number | null;
  dailyTokenLimit: number | null;
  allowedModels: string[] | null;
  isEnabled: boolean;
  actor: StaffSession;
}) {
  await verifyPermission(input.actor, { requireManageAiModels: true }, "ai_limits:upsert");

  await withTransaction(async (tx) => {
    await tx
      .insert(aiUserLimits)
      .values({
        userId: input.userId,
        monthlyTokenLimit: input.monthlyTokenLimit,
        monthlyCostLimitUsd: input.monthlyCostLimitUsd,
        dailyTokenLimit: input.dailyTokenLimit,
        allowedModelsJson: input.allowedModels,
        isEnabled: input.isEnabled,
        updatedBy: input.actor.userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: aiUserLimits.userId,
        set: {
          monthlyTokenLimit: input.monthlyTokenLimit,
          monthlyCostLimitUsd: input.monthlyCostLimitUsd,
          dailyTokenLimit: input.dailyTokenLimit,
          allowedModelsJson: input.allowedModels,
          isEnabled: input.isEnabled,
          updatedBy: input.actor.userId,
          updatedAt: new Date(),
        },
      });

    await tx.insert(auditLog).values({
      id: newId("aud"),
      actorId: input.actor.userId,
      actorRole: input.actor.role,
      action: "ai_limits:update",
      entityType: "user",
      entityId: input.userId,
      metadata: {
        monthlyTokenLimit: input.monthlyTokenLimit,
        monthlyCostLimitUsd: input.monthlyCostLimitUsd,
        dailyTokenLimit: input.dailyTokenLimit,
        isEnabled: input.isEnabled,
      },
    });
  });
}
