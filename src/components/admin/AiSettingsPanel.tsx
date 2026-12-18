"use client";

import { staffFetch } from "@/lib/passkey-client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BrainCircuit, ShieldCheck, Gauge } from "lucide-react";

interface AiModelRow {
  id: string;
  providerModelId: string;
  displayName: string;
  description: string;
  enabled: boolean;
  inputPricePer1mUsd: number;
  outputPricePer1mUsd: number;
  contextWindow: number;
  maxOutputTokens: number;
}

interface StaffMember {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface UserLimitRow {
  userId: string;
  monthlyTokenLimit: number | null;
  monthlyCostLimitUsd: number | null;
  dailyTokenLimit: number | null;
  allowedModelsJson: string[] | null;
  isEnabled: boolean;
}

export function AiSettingsPanel({
  initialModels,
  staff,
  userLimits,
  initialAllowPii,
  initialRetentionDays,
  initialInsightsSchedule,
  enforceLimitsFlag,
}: {
  initialModels: AiModelRow[];
  staff: StaffMember[];
  userLimits: UserLimitRow[];
  initialAllowPii: boolean;
  initialRetentionDays: number;
  initialInsightsSchedule: "off" | "daily" | "weekly";
  enforceLimitsFlag: boolean;
}) {
  const router = useRouter();
  const [models, setModels] = useState<AiModelRow[]>(initialModels);
  const [allowPii, setAllowPii] = useState(initialAllowPii);
  const [retentionDays, setRetentionDays] = useState(String(initialRetentionDays));
  const [insightsSchedule, setInsightsSchedule] = useState(initialInsightsSchedule);
  const [status, setStatus] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Per-user quota editor
  const [limitUserId, setLimitUserId] = useState(staff[0]?.id || "");
  const selectedExistingLimit = userLimits.find((l) => l.userId === limitUserId);
  const [monthlyTokens, setMonthlyTokens] = useState(
    selectedExistingLimit?.monthlyTokenLimit ? String(selectedExistingLimit.monthlyTokenLimit) : ""
  );
  const [monthlyCost, setMonthlyCost] = useState(
    selectedExistingLimit?.monthlyCostLimitUsd ? String(selectedExistingLimit.monthlyCostLimitUsd) : ""
  );
  const [dailyTokens, setDailyTokens] = useState(
    selectedExistingLimit?.dailyTokenLimit ? String(selectedExistingLimit.dailyTokenLimit) : ""
  );
  const [limitEnabled, setLimitEnabled] = useState(selectedExistingLimit?.isEnabled ?? true);

  const selectLimitUser = (uid: string) => {
    setLimitUserId(uid);
    const found = userLimits.find((l) => l.userId === uid);
    setMonthlyTokens(found?.monthlyTokenLimit ? String(found.monthlyTokenLimit) : "");
    setMonthlyCost(found?.monthlyCostLimitUsd ? String(found.monthlyCostLimitUsd) : "");
    setDailyTokens(found?.dailyTokenLimit ? String(found.dailyTokenLimit) : "");
    setLimitEnabled(found?.isEnabled ?? true);
  };

  const saveModel = async (m: AiModelRow) => {
    setBusy(true);
    setStatus(null);
    try {
      const res = await staffFetch("/api/v1/pro-admin/intelligence/models", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: m.id,
          providerModelId: m.providerModelId,
          displayName: m.displayName,
          enabled: m.enabled,
          inputPricePer1mUsd: Number(m.inputPricePer1mUsd),
          outputPricePer1mUsd: Number(m.outputPricePer1mUsd),
          contextWindow: Number(m.contextWindow),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to update model.");
      setStatus({ tone: "ok", text: `Saved ${m.displayName} (${m.providerModelId}) pricing & config.` });
      router.refresh();
    } catch (e) {
      setStatus({ tone: "err", text: e instanceof Error ? e.message : "Model update error." });
    } finally {
      setBusy(false);
    }
  };

  const saveSetting = async (key: string, value: unknown, okText: string) => {
    setBusy(true);
    setStatus(null);
    try {
      const res = await staffFetch("/api/v1/pro-admin/ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_setting", key, value }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save setting.");
      setStatus({ tone: "ok", text: okText });
      router.refresh();
    } catch (e) {
      setStatus({ tone: "err", text: e instanceof Error ? e.message : "Error saving setting." });
    } finally {
      setBusy(false);
    }
  };

  const saveUserLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!limitUserId) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch("/api/v1/pro-admin/intelligence/usage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: limitUserId,
          monthlyTokenLimit: monthlyTokens.trim() ? Number(monthlyTokens) : null,
          monthlyCostLimitUsd: monthlyCost.trim() ? Number(monthlyCost) : null,
          dailyTokenLimit: dailyTokens.trim() ? Number(dailyTokens) : null,
          allowedModels: null,
          isEnabled: limitEnabled,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save user limit.");
      setStatus({ tone: "ok", text: "Saved AI quota configuration for staff member." });
      router.refresh();
    } catch (e) {
      setStatus({ tone: "err", text: e instanceof Error ? e.message : "Failed to save quota." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 pt-2">
      {status && (
        <div
          role={status.tone === "err" ? "alert" : "status"}
          className={`rounded-lg border px-4 py-3 text-xs font-medium ${
            status.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {status.text}
        </div>
      )}

      {/* AI Models Registry (Sol & Terra) */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 flex items-center gap-2">
          <BrainCircuit className="h-4 w-4 text-orange-600" aria-hidden="true" />
          <div>
            <h2 className="text-base font-bold text-slate-900">AI Models &amp; Pricing (Sol &amp; Terra)</h2>
            <p className="text-xs text-slate-500">
              Edit underlying OpenAI model IDs and per-1M token USD prices. Historical ledger rows retain the price active at call time.
            </p>
          </div>
        </div>
        <div className="divide-y divide-slate-100 p-5 space-y-4">
          {models.map((m, idx) => (
            <div key={m.id} className="pt-4 first:pt-0 grid gap-3 sm:grid-cols-6 items-end">
              <div>
                <label className="block font-mono text-[10px] uppercase text-slate-500 mb-1">Display Name</label>
                <input
                  type="text"
                  value={m.displayName}
                  onChange={(e) => {
                    const next = [...models];
                    next[idx] = { ...m, displayName: e.target.value };
                    setModels(next);
                  }}
                  className="w-full h-9 rounded border border-slate-300 px-2.5 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-slate-500 mb-1">OpenAI Model ID</label>
                <input
                  type="text"
                  value={m.providerModelId}
                  onChange={(e) => {
                    const next = [...models];
                    next[idx] = { ...m, providerModelId: e.target.value };
                    setModels(next);
                  }}
                  className="w-full h-9 rounded border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-slate-500 mb-1">Input $/1M tok</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={m.inputPricePer1mUsd}
                  onChange={(e) => {
                    const next = [...models];
                    next[idx] = { ...m, inputPricePer1mUsd: Number(e.target.value) };
                    setModels(next);
                  }}
                  className="w-full h-9 rounded border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] uppercase text-slate-500 mb-1">Output $/1M tok</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={m.outputPricePer1mUsd}
                  onChange={(e) => {
                    const next = [...models];
                    next[idx] = { ...m, outputPricePer1mUsd: Number(e.target.value) };
                    setModels(next);
                  }}
                  className="w-full h-9 rounded border border-slate-300 px-2.5 font-mono text-xs"
                />
              </div>
              <div className="flex items-center gap-2 h-9">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={m.enabled}
                    onChange={(e) => {
                      const next = [...models];
                      next[idx] = { ...m, enabled: e.target.checked };
                      setModels(next);
                    }}
                  />
                  Enabled
                </label>
              </div>
              <div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveModel(m)}
                  className="w-full h-9 rounded bg-[#14171a] px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Save {m.displayName}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* AI Privacy, PII Redaction & Conversation Retention */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">AI Intelligence Privacy &amp; Retention</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200 p-4 space-y-2">
            <p className="text-sm font-semibold text-slate-900">Applicant PII Redaction</p>
            <p className="text-xs text-slate-600">
              When unchecked (recommended default), AI tools send only candidate receipt IDs, redacted CV text, and aggregates to OpenAI.
            </p>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 pt-1">
              <input
                type="checkbox"
                disabled={busy}
                checked={allowPii}
                onChange={(e) => {
                  setAllowPii(e.target.checked);
                  void saveSetting("ai_allow_pii_to_openai", e.target.checked, "AI PII redaction policy updated.");
                }}
              />
              Allow personal identifiers in OpenAI tool payloads
            </label>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 space-y-2">
            <p className="text-sm font-semibold text-slate-900">AI Conversation Retention (Days)</p>
            <p className="text-xs text-slate-600">
              Default retention period for persisted Intelligence threads under QFL&apos;s NDPA 2023 policy.
            </p>
            <div className="flex items-center gap-2 pt-1">
              <input
                type="number"
                min={7}
                max={730}
                value={retentionDays}
                onChange={(e) => setRetentionDays(e.target.value)}
                className="w-24 h-9 rounded border border-slate-300 px-2.5 text-xs font-mono"
              />
              <button
                type="button"
                disabled={busy || !Number.isInteger(Number(retentionDays)) || Number(retentionDays) < 7 || Number(retentionDays) > 730}
                onClick={() =>
                  void saveSetting(
                    "ai_conversation_retention_days",
                    Number(retentionDays),
                    "AI conversation retention policy updated."
                  )
                }
                className="h-9 rounded bg-[#14171a] px-3 text-xs font-semibold text-white"
              >
                Save
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 space-y-2">
            <p className="text-sm font-semibold text-slate-900">Scheduled Insights Cadence</p>
            <p className="text-xs text-slate-600">
              Daily summaries run at 7 am Lagos time. Weekly summaries run on Mondays. You can also generate a summary at any time.
            </p>
            <select
              value={insightsSchedule}
              disabled={busy}
              onChange={(e) => {
                const v = e.target.value as "off" | "daily" | "weekly";
                setInsightsSchedule(v);
                void saveSetting("ai_insights_schedule", v, `Platform insights schedule set to ${v}.`);
              }}
              className="w-full h-9 rounded border border-slate-300 bg-white px-2.5 text-xs"
            >
              <option value="off">Off (On-demand only)</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </div>
        </div>
      </section>

      {/* AI Per-User Quota Hooks */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-orange-600" aria-hidden="true" />
            <h2 className="text-base font-bold text-slate-900">AI User Quota Limits</h2>
          </div>
          <span className="rounded bg-slate-100 px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-700">
            AI_ENFORCE_LIMITS = {enforceLimitsFlag ? "true (Enforced)" : "false (Tracking & Warnings Only)"}
          </span>
        </div>
        <form onSubmit={saveUserLimit} className="grid gap-3 sm:grid-cols-6 items-end">
          <div className="sm:col-span-2">
            <label className="block font-mono text-[10px] uppercase text-slate-500 mb-1">Staff Member</label>
            <select
              value={limitUserId}
              onChange={(e) => selectLimitUser(e.target.value)}
              className="w-full h-9 rounded border border-slate-300 bg-white px-2.5 text-xs"
            >
              {staff.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-mono text-[10px] uppercase text-slate-500 mb-1">Monthly Tokens</label>
            <input
              type="number"
              min={0}
              placeholder="Unlimited"
              value={monthlyTokens}
              onChange={(e) => setMonthlyTokens(e.target.value)}
              className="w-full h-9 rounded border border-slate-300 px-2.5 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block font-mono text-[10px] uppercase text-slate-500 mb-1">Monthly USD Cap</label>
            <input
              type="number"
              min={0}
              step="0.5"
              placeholder="Unlimited"
              value={monthlyCost}
              onChange={(e) => setMonthlyCost(e.target.value)}
              className="w-full h-9 rounded border border-slate-300 px-2.5 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block font-mono text-[10px] uppercase text-slate-500 mb-1">Daily Tokens</label>
            <input
              type="number"
              min={0}
              placeholder="Unlimited"
              value={dailyTokens}
              onChange={(e) => setDailyTokens(e.target.value)}
              className="w-full h-9 rounded border border-slate-300 px-2.5 font-mono text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={limitEnabled}
                onChange={(e) => setLimitEnabled(e.target.checked)}
              />
              On
            </label>
            <button
              type="submit"
              disabled={busy}
              className="flex-1 h-9 rounded bg-orange-600 px-3 text-xs font-semibold text-white"
            >
              Save
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
