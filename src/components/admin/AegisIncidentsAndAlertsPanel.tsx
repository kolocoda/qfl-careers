"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Eye,
  Mail,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  X,
} from "lucide-react";
import { staffFetch } from "@/lib/passkey-client";

interface IncidentRow {
  id: string;
  reference: string;
  type: string;
  playbookLabel: string;
  severity: string;
  status: string;
  outcome: string;
  autoRemediationStatus: string;
  sourceIp: string;
  targetMethod: string | null;
  targetPath: string | null;
  eventCount: number;
  actionCount: number;
  firstSeen: string;
  lastSeen: string;
  aiSummary: string | null;
}

interface ResponderConfig {
  autonomyMode: "off" | "suggest_only" | "auto_low_risk" | "auto_low_and_medium";
  killSwitch: boolean;
  envKillSwitchActive?: boolean;
  hourlyActionCap: number;
  enabledActions: Record<string, boolean>;
}

interface ActionMeta {
  type: string;
  label: string;
  riskTier: "low" | "medium";
  description: string;
  reversible: boolean;
}

interface RemediationActionRow {
  id: string;
  incidentId: string;
  actionType: string;
  actionLabel: string;
  riskTier: string;
  target: string;
  status: string;
  resultDetail: string;
  errorMessage: string | null;
  verified: boolean;
  verificationNote: string | null;
  reversible: boolean;
  rollbackInstructions: string | null;
  executedBy: string;
  executedAt: string;
}

interface IncidentDetailPayload {
  incident: IncidentRow & {
    matchedRule: string | null;
    payloadExcerpt: string | null;
    verificationSummary: string | null;
    targetAccountMasked: string | null;
  };
  playbook: {
    label: string;
    shortDescription: string;
    handlerLocation: string;
    immediateStop: string[];
    recommendedSteps: string[];
    rootCauseFix: string[];
    whereToFix: string[];
    verificationSteps: string[];
    ndpaNoticeRequired: boolean;
  };
  actions: RemediationActionRow[];
  notifications: Array<{
    id: string;
    templateName: string;
    toEmailMasked: string;
    status: string;
    errorMessage: string | null;
    sentAt: string | null;
    createdAt: string;
  }>;
}

interface NotificationsPayload {
  config: {
    cooldownMinutes: number;
    stormThresholdCount: number;
    stormWindowMinutes: number;
    extraEmails: string[];
    webhookUrl: string;
    enabledTemplates: {
      aegis_critical_alert: boolean;
      aegis_auto_resolved: boolean;
      aegis_manual_action: boolean;
      aegis_storm_digest: boolean;
    };
  };
  dryRunEnabled: boolean;
  fallbackEmailMasked: string | null;
  activeAdminRecipients: Array<{ name: string; emailMasked: string; source: string }>;
  personalPreferences: {
    aegisNotifyT2AutoResolved: boolean;
    aegisNotifyT4Digest: boolean;
  };
  notifications: Array<{
    id: string;
    incidentId: string | null;
    templateName: string;
    toEmailMasked: string;
    subject: string;
    status: string;
    errorMessage: string | null;
    sentAt: string | null;
    createdAt: string;
  }>;
}

interface TemplatePreviewItem {
  templateName: string;
  subject: string;
  preheader: string;
  textBody: string;
  htmlBody: string;
}

function statusPill(status: string) {
  if (status === "resolved_auto" || status === "contained") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
        <ShieldCheck className="h-3 w-3" />
        Auto-resolved by AI
      </span>
    );
  }
  if (status === "needs_manual" || status === "open") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800">
        <AlertTriangle className="h-3 w-3" />
        Needs manual action
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function AegisIncidentsPanel({
  canManage,
  initialIncidentId,
}: {
  canManage: boolean;
  initialIncidentId?: string | null;
}) {
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [config, setConfig] = useState<ResponderConfig | null>(null);
  const [catalog, setCatalog] = useState<ActionMeta[]>([]);
  const [recentActions, setRecentActions] = useState<RemediationActionRow[]>([]);
  const [drawer, setDrawer] = useState<IncidentDetailPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const loadData = useCallback(async () => {
    const res = await fetch("/api/v1/pro-admin/aegis/incidents", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setIncidents(json.incidents || []);
      setConfig(json.responderConfig || null);
      setCatalog(json.actionCatalog || []);
      setRecentActions(json.recentActions || []);
    }
  }, []);

  const openIncident = useCallback(async (id: string) => {
    const res = await fetch(`/api/v1/pro-admin/aegis/incidents/${id}`, { cache: "no-store" });
    if (res.ok) {
      setDrawer(await res.json());
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (initialIncidentId) {
      void openIncident(initialIncidentId);
    }
  }, [initialIncidentId, openIncident]);

  const saveResponderConfig = async (next: ResponderConfig, okText: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await staffFetch("/api/v1/pro-admin/aegis/incidents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          autonomyMode: next.autonomyMode,
          killSwitch: next.killSwitch,
          hourlyActionCap: next.hourlyActionCap,
          enabledActions: next.enabledActions,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to update AI Responder policy.");
      setConfig(json.responderConfig);
      setMsg({ tone: "ok", text: okText });
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Update failed." });
    } finally {
      setBusy(false);
    }
  };

  const handleIncidentMutation = async (
    incidentId: string,
    body: Record<string, unknown>,
    okText: string
  ) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await staffFetch(`/api/v1/pro-admin/aegis/incidents/${incidentId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Action failed.");
      setMsg({ tone: "ok", text: okText });
      await Promise.all([loadData(), openIncident(incidentId)]);
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Action failed." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 sm:p-5 space-y-6">
      {msg && (
        <div
          role={msg.tone === "err" ? "alert" : "status"}
          className={`rounded-lg border px-4 py-2.5 text-xs font-semibold ${
            msg.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* AI AUTO-RESPONDER POLICY PANEL */}
      {config && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Sliders className="h-4 w-4 text-orange-600" />
                AEGIS AI Auto-Responder Policy &amp; Guardrails
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Deterministic allowlisted actions with Passkey Step-Up rollback, hourly action cap, and never-block allowlist protection.
              </p>
            </div>
            {canManage && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void saveResponderConfig(
                    { ...config, killSwitch: !config.killSwitch },
                    config.killSwitch ? "AEGIS AI Auto-Responder resumed." : "AEGIS AI Auto-Responder paused via Kill Switch."
                  )
                }
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors ${
                  config.killSwitch
                    ? "bg-emerald-600 text-white hover:bg-emerald-700"
                    : "bg-red-600 text-white hover:bg-red-700"
                }`}
              >
                {config.killSwitch ? <PlayCircle className="h-4 w-4" /> : <PauseCircle className="h-4 w-4" />}
                {config.killSwitch ? "Resume AI Responder" : "Pause AI Responder (Kill Switch)"}
              </button>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="block font-mono text-[10px] font-bold uppercase text-slate-500">
                Autonomy Mode
              </label>
              <select
                value={config.autonomyMode}
                disabled={!canManage || busy}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    autonomyMode: e.target.value as ResponderConfig["autonomyMode"],
                  })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-800"
              >
                <option value="off">Off (alert only)</option>
                <option value="suggest_only">Suggest only (Passkey approval required)</option>
                <option value="auto_low_risk">Auto Low-Risk (recommended default)</option>
                <option value="auto_low_and_medium">Auto Low + Enabled Medium-Risk</option>
              </select>
            </div>
            <div>
              <label className="block font-mono text-[10px] font-bold uppercase text-slate-500">
                Hourly Auto-Action Cap (1–200)
              </label>
              <input
                type="number"
                min={1}
                max={200}
                disabled={!canManage || busy}
                value={config.hourlyActionCap}
                onChange={(e) =>
                  setConfig({ ...config, hourlyActionCap: Math.max(1, Number(e.target.value || 20)) })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div className="flex items-end">
              {canManage && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveResponderConfig(config, "AEGIS Auto-Responder settings saved.")}
                  className="w-full rounded-lg bg-[#14171a] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Policy (Passkey Step-Up)
                </button>
              )}
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {catalog.map((act) => (
              <label
                key={act.type}
                className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-xs cursor-pointer"
              >
                <input
                  type="checkbox"
                  disabled={!canManage || busy}
                  checked={Boolean(config.enabledActions[act.type])}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      enabledActions: { ...config.enabledActions, [act.type]: e.target.checked },
                    })
                  }
                  className="mt-0.5"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{act.label}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${
                        act.riskTier === "low"
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {act.riskTier} risk
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 leading-snug">{act.description}</p>
                </div>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* INCIDENTS TABLE */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Correlated Security Incidents ({incidents.length})</h3>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 font-mono text-[10px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Incident Ref</th>
                <th className="px-3 py-2.5">Threat</th>
                <th className="px-3 py-2.5">Severity</th>
                <th className="px-3 py-2.5">Source IP</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Events / Actions</th>
                <th className="px-3 py-2.5 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {incidents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    No correlated high/critical security incidents recorded.
                  </td>
                </tr>
              ) : (
                incidents.map((inc) => (
                  <tr key={inc.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-mono font-bold text-slate-900">{inc.reference}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{inc.playbookLabel}</div>
                      <div className="font-mono text-[10px] text-slate-500 truncate max-w-[220px]">
                        {(inc.targetMethod || "HTTP").toUpperCase()} {inc.targetPath || "/"}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          inc.severity === "critical"
                            ? "bg-red-100 text-red-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {inc.severity}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700">{inc.sourceIp}</td>
                    <td className="px-3 py-2.5">{statusPill(inc.status)}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums">
                      {inc.eventCount} evt · {inc.actionCount} act
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void openIncident(inc.id)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                      >
                        <Eye className="h-3.5 w-3.5" /> Drawer
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* RECENT REMEDIATION ACTIONS WITH UNDO */}
      {recentActions.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-bold text-slate-900">Recent AI Remediation Actions (Hash-Chained)</h3>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 font-mono text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Target</th>
                  <th className="px-3 py-2">Result</th>
                  <th className="px-3 py-2 text-right">Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {recentActions.slice(0, 12).map((a) => (
                  <tr key={a.id}>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {new Date(a.executedAt).toLocaleString("en-GB")}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-900">{a.actionLabel}</td>
                    <td className="px-3 py-2 font-mono text-slate-700">{a.target}</td>
                    <td className="px-3 py-2 text-slate-700">
                      <span className="font-semibold uppercase text-[10px] mr-1.5">{a.status}</span>
                      {a.resultDetail}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {canManage && a.status === "executed" && a.reversible && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleIncidentMutation(
                              a.incidentId,
                              { action: "rollback_action", actionId: a.id },
                              `Rolled back ${a.actionLabel}.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          <RotateCcw className="h-3 w-3" /> Undo
                        </button>
                      )}
                      {canManage && a.status === "proposed" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleIncidentMutation(
                              a.incidentId,
                              { action: "approve_action", actionId: a.id },
                              `Approved and executed ${a.actionLabel}.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded bg-orange-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-orange-700"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Approve
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* INCIDENT DETAIL DRAWER */}
      {drawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]">
          <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 bg-[#14171a] px-5 py-4 text-white">
              <div>
                <div className="flex items-center gap-2 font-mono text-xs text-orange-400">
                  <span>{drawer.incident.reference}</span>
                  <span>·</span>
                  <span className="uppercase">{drawer.incident.severity}</span>
                </div>
                <h3 className="mt-1 text-base font-bold">{drawer.playbook.label}</h3>
              </div>
              <button
                type="button"
                onClick={() => setDrawer(null)}
                className="rounded p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
                aria-label="Close incident drawer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {drawer.playbook.ndpaNoticeRequired && (
                <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900 font-medium">
                  Possible personal data exposure. Under NDPA 2023, assess 72-hour NDPC breach notification requirements with your Data Protection Officer.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                {statusPill(drawer.incident.status)}
                {canManage && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleIncidentMutation(
                          drawer.incident.id,
                          { action: "set_status", status: "resolved_manual" },
                          "Incident marked resolved."
                        )
                      }
                      className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100"
                    >
                      Mark Resolved
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleIncidentMutation(
                          drawer.incident.id,
                          { action: "set_status", status: "false_positive" },
                          "Incident marked false positive."
                        )
                      }
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      False Positive
                    </button>
                  </div>
                )}
              </div>

              {drawer.incident.payloadExcerpt && (
                <div>
                  <p className="font-mono text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Escaped Payload Sample
                  </p>
                  <pre className="rounded border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] whitespace-pre-wrap break-all text-slate-800">
                    {drawer.incident.payloadExcerpt}
                  </pre>
                </div>
              )}

              {/* Actions Taken */}
              <div className="space-y-2">
                <h4 className="font-mono text-[11px] font-bold uppercase text-slate-600">
                  Actions Taken by AEGIS AI ({drawer.actions.length})
                </h4>
                {drawer.actions.length === 0 ? (
                  <p className="text-slate-500">No automatic remediation actions recorded.</p>
                ) : (
                  <div className="space-y-2">
                    {drawer.actions.map((a) => (
                      <div key={a.id} className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">
                            {a.actionLabel} <span className="font-mono text-[10px] uppercase text-slate-500">({a.status})</span>
                          </p>
                          <p className="text-slate-600">{a.resultDetail}</p>
                          {a.verificationNote && (
                            <p className="text-[11px] text-emerald-700 mt-0.5">Verified: {a.verificationNote}</p>
                          )}
                        </div>
                        {canManage && a.status === "executed" && a.reversible && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleIncidentMutation(
                                drawer.incident.id,
                                { action: "rollback_action", actionId: a.id },
                                `Rolled back ${a.actionLabel}.`
                              )
                            }
                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900"
                          >
                            <RotateCcw className="h-3 w-3" /> Undo (Passkey)
                          </button>
                        )}
                        {canManage && a.status === "proposed" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void handleIncidentMutation(
                                drawer.incident.id,
                                { action: "approve_action", actionId: a.id },
                                `Approved ${a.actionLabel}.`
                              )
                            }
                            className="inline-flex items-center gap-1 rounded bg-orange-600 px-2.5 py-1 font-semibold text-white"
                          >
                            <CheckCircle2 className="h-3 w-3" /> Approve (Passkey)
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Playbook Guidance */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                <h4 className="font-mono text-[11px] font-bold uppercase text-slate-700">
                  Playbook Fix Guidance
                </h4>
                <div>
                  <p className="font-semibold text-slate-800">Where to fix:</p>
                  <ul className="list-disc pl-4 mt-1 space-y-0.5 text-slate-700">
                    {drawer.playbook.whereToFix.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="font-semibold text-slate-800">Recommended steps:</p>
                  <ol className="list-decimal pl-4 mt-1 space-y-0.5 text-slate-700">
                    {drawer.playbook.recommendedSteps.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                </div>
              </div>

              {/* Notification Log */}
              <div className="space-y-2">
                <h4 className="font-mono text-[11px] font-bold uppercase text-slate-600">
                  Admin Alerts Sent ({drawer.notifications.length})
                </h4>
                {drawer.notifications.length === 0 ? (
                  <p className="text-slate-500">No alert emails queued for this incident yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {drawer.notifications.map((n) => (
                      <li key={n.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-slate-800">{n.templateName}</span>
                          <span className="ml-2 text-slate-500">→ {n.toEmailMasked}</span>
                        </div>
                        <span className="font-mono text-[10px] uppercase font-bold text-slate-700">
                          {n.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AegisNotificationsAndTemplatesPanel({ canManage }: { canManage: boolean }) {
  const [data, setData] = useState<NotificationsPayload | null>(null);
  const [templates, setTemplates] = useState<Record<string, TemplatePreviewItem> | null>(null);
  const [selectedTpl, setSelectedTpl] = useState<
    "aegis_critical_alert" | "aegis_auto_resolved" | "aegis_manual_action" | "aegis_storm_digest"
  >("aegis_critical_alert");
  const [previewMode, setPreviewMode] = useState<"html" | "text">("html");
  const [extraEmailsDraft, setExtraEmailsDraft] = useState("");
  const [webhookDraft, setWebhookDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    const [nRes, tRes] = await Promise.all([
      fetch("/api/v1/pro-admin/aegis/notifications", { cache: "no-store" }),
      fetch("/api/v1/pro-admin/aegis/templates", { cache: "no-store" }),
    ]);
    if (nRes.ok) {
      const json: NotificationsPayload = await nRes.json();
      setData(json);
      setExtraEmailsDraft((json.config.extraEmails || []).join(", "));
      setWebhookDraft(json.config.webhookUrl || "");
    }
    if (tRes.ok) {
      const json = await tRes.json();
      setTemplates(json.templates || null);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const saveGlobalSettings = async () => {
    if (!data) return;
    setBusy(true);
    setMsg(null);
    try {
      const extraEmails = extraEmailsDraft
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await staffFetch("/api/v1/pro-admin/aegis/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_global",
          cooldownMinutes: data.config.cooldownMinutes,
          stormThresholdCount: data.config.stormThresholdCount,
          stormWindowMinutes: data.config.stormWindowMinutes,
          extraEmails,
          webhookUrl: webhookDraft.trim(),
          enabledTemplates: {
            aegis_auto_resolved: data.config.enabledTemplates.aegis_auto_resolved,
            aegis_storm_digest: data.config.enabledTemplates.aegis_storm_digest,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save notification settings.");
      setMsg({ tone: "ok", text: "Notification settings saved." });
      await loadAll();
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Save failed." });
    } finally {
      setBusy(false);
    }
  };

  const savePersonalPrefs = async (t2: boolean, t4: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/v1/pro-admin/aegis/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_personal",
          aegisNotifyT2AutoResolved: t2,
          aegisNotifyT4Digest: t4,
        }),
      });
      if (!res.ok) throw new Error("Failed to save personal alert preferences.");
      setMsg({ tone: "ok", text: "Personal notification preferences updated." });
      await loadAll();
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Update failed." });
    } finally {
      setBusy(false);
    }
  };

  const handleSendTestEmail = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/v1/pro-admin/aegis/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template: selectedTpl }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Test email failed.");
      setMsg({ tone: "ok", text: `Sent [TEST] email (${json.status}): ${json.subject}` });
      await loadAll();
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Test send failed." });
    } finally {
      setBusy(false);
    }
  };

  const activePreview = templates?.[selectedTpl];

  return (
    <div className="p-4 sm:p-5 space-y-6">
      {msg && (
        <div
          role={msg.tone === "err" ? "alert" : "status"}
          className={`rounded-lg border px-4 py-2.5 text-xs font-semibold ${
            msg.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* NOTIFICATION SETTINGS */}
      {data && (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Bell className="h-4 w-4 text-orange-600" />
                Admin Alert Routing &amp; Throttling
              </h3>
              {data.dryRunEnabled && (
                <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                  DRY-RUN MODE
                </span>
              )}
            </div>

            <div>
              <p className="font-mono text-[10px] font-bold uppercase text-slate-500">
                Active Admin Recipients (resolved live from DB)
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {data.activeAdminRecipients.map((r, i) => (
                  <span
                    key={i}
                    className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800"
                  >
                    {r.name} ({r.emailMasked}) · <span className="font-mono text-[10px] text-slate-500">{r.source}</span>
                  </span>
                ))}
              </div>
              {data.fallbackEmailMasked && (
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Zero-admin fallback env: <span className="font-mono">{data.fallbackEmailMasked}</span>
                </p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block font-mono text-[10px] font-bold uppercase text-slate-500">Cooldown (min)</label>
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={data.config.cooldownMinutes}
                  onChange={(e) =>
                    setData({
                      ...data,
                      config: { ...data.config, cooldownMinutes: Number(e.target.value || 15) },
                    })
                  }
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] font-bold uppercase text-slate-500">Storm Count</label>
                <input
                  type="number"
                  min={2}
                  max={50}
                  value={data.config.stormThresholdCount}
                  onChange={(e) =>
                    setData({
                      ...data,
                      config: { ...data.config, stormThresholdCount: Number(e.target.value || 5) },
                    })
                  }
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] font-bold uppercase text-slate-500">Storm Window (min)</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={data.config.stormWindowMinutes}
                  onChange={(e) =>
                    setData({
                      ...data,
                      config: { ...data.config, stormWindowMinutes: Number(e.target.value || 10) },
                    })
                  }
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block font-mono text-[10px] font-bold uppercase text-slate-500">
                Extra Security Mailboxes (comma-separated)
              </label>
              <input
                type="text"
                value={extraEmailsDraft}
                onChange={(e) => setExtraEmailsDraft(e.target.value)}
                placeholder="secops@quantumforgelabs.com"
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="block font-mono text-[10px] font-bold uppercase text-slate-500">
                Secondary Escalation Webhook (HTTPS — Slack / WhatsApp)
              </label>
              <input
                type="url"
                value={webhookDraft}
                onChange={(e) => setWebhookDraft(e.target.value)}
                placeholder="https://hooks.slack.com/services/..."
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
              />
            </div>

            {canManage && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveGlobalSettings()}
                className="rounded-lg bg-[#14171a] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Save Notification Settings (Passkey Step-Up)
              </button>
            )}
          </div>

          {/* PERSONAL PREFERENCES + DELIVERY LOG */}
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Your Personal Alert Preferences</h3>
              <p className="text-xs text-slate-500">
                Critical Alerts (T1) and Manual Action Needed (T3) are mandatory for all active Admins and cannot be disabled.
              </p>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={data.personalPreferences.aegisNotifyT2AutoResolved}
                  onChange={(e) =>
                    void savePersonalPrefs(
                      e.target.checked,
                      data.personalPreferences.aegisNotifyT4Digest
                    )
                  }
                />
                Receive T2 Auto-Resolved confirmation emails
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={data.personalPreferences.aegisNotifyT4Digest}
                  onChange={(e) =>
                    void savePersonalPrefs(
                      data.personalPreferences.aegisNotifyT2AutoResolved,
                      e.target.checked
                    )
                  }
                />
                Receive T4 Storm Digest emails
              </label>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-900">
                Recent Security Email Deliveries ({data.notifications.length})
              </h3>
              <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 text-xs">
                {data.notifications.length === 0 ? (
                  <p className="py-4 text-center text-slate-400">No AEGIS security emails recorded yet.</p>
                ) : (
                  data.notifications.slice(0, 15).map((n) => (
                    <div key={n.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] font-semibold text-slate-900 truncate">
                          {n.templateName} → {n.toEmailMasked}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">{n.subject}</p>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          n.status === "sent" || n.status === "delivered"
                            ? "bg-emerald-100 text-emerald-800"
                            : n.status === "failed" || n.status === "bounced"
                            ? "bg-red-100 text-red-800"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {n.status}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TEMPLATE PREVIEW & TEST SENDER */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Mail className="h-4 w-4 text-orange-600" />
              Security Email Templates Preview &amp; Test Send
            </h3>
            <p className="text-xs text-slate-500">
              Preview HTML &amp; plain-text pairs for T1–T4 with realistic sample data, or send a rate-limited [TEST] email to your admin inbox.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedTpl}
              onChange={(e) => setSelectedTpl(e.target.value as typeof selectedTpl)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
            >
              <option value="aegis_critical_alert">T1: Critical Alert</option>
              <option value="aegis_auto_resolved">T2: Auto-Resolved by AI</option>
              <option value="aegis_manual_action">T3: Manual Action Needed</option>
              <option value="aegis_storm_digest">T4: Storm Digest</option>
            </select>
            <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setPreviewMode("html")}
                className={`px-2.5 py-1.5 font-semibold ${previewMode === "html" ? "bg-slate-900 text-white" : "bg-white text-slate-700"}`}
              >
                HTML
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode("text")}
                className={`px-2.5 py-1.5 font-semibold ${previewMode === "text" ? "bg-slate-900 text-white" : "bg-white text-slate-700"}`}
              >
                Plain Text
              </button>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSendTestEmail()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              Send [TEST] email to me
            </button>
          </div>
        </div>

        {activePreview && (
          <div className="space-y-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="font-mono font-bold text-slate-500">SUBJECT: </span>
              <span className="font-semibold text-slate-900">{activePreview.subject}</span>
            </div>
            {previewMode === "html" ? (
              <iframe
                title={`Preview ${selectedTpl}`}
                sandbox=""
                srcDoc={activePreview.htmlBody}
                className="h-[520px] w-full rounded-lg border border-slate-200 bg-white"
              />
            ) : (
              <pre className="max-h-[520px] overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs whitespace-pre-wrap text-slate-800">
                {activePreview.textBody}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
