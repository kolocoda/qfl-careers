"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Play,
  RotateCcw,
  Activity,
  Shield,
  Wrench,
  ArrowRight,
  Clock,
  CheckCircle2,
  AlertOctagon,
  Slash,
  ShieldAlert,
} from "lucide-react";

interface OutboxRow {
  id: string;
  operationKey: string;
  topic: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface AuditRow {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  actorName?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

interface AiToolCallRow {
  id: string;
  toolName: string;
  argumentsJson: Record<string, unknown>;
  rowCount: number;
  durationMs: number;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  userName: string | null;
}

export function PipelineClient({
  jobs,
  audits,
  toolCalls = [],
  totalAudits = 0,
  totalToolCalls = 0,
  canOperate,
  canViewAegis = false,
}: {
  jobs: OutboxRow[];
  audits: AuditRow[];
  toolCalls?: AiToolCallRow[];
  totalAudits?: number;
  totalToolCalls?: number;
  canOperate: boolean;
  canViewAegis?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [jobFilter, setJobFilter] = useState<"all" | "failed" | "pending" | "completed">("all");

  const runWorker = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/v1/pro-admin/ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_worker" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "Worker execution failed.");
      setStatusMsg(
        `Worker finished: ${data.processed ?? 0} processed, ${data.completed ?? 0} completed, ${data.failed ?? 0} failed.`
      );
      router.refresh();
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Worker error.");
    } finally {
      setBusy(false);
    }
  };

  const replay = async (outboxId: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/v1/pro-admin/ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "replay_job", outboxId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "Replay failed.");
      setStatusMsg(`Job ${outboxId} replayed and processed.`);
      router.refresh();
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Replay error.");
    } finally {
      setBusy(false);
    }
  };

  const counts = {
    pending: jobs.filter((j) => j.status === "pending" || j.status === "leased").length,
    completed: jobs.filter((j) => j.status === "completed").length,
    failed: jobs.filter((j) => j.status === "failed" || j.status === "dead_letter").length,
    cancelled: jobs.filter((j) => j.status === "cancelled").length,
  };

  const visibleJobs = jobs.filter((j) => {
    if (jobFilter === "failed") return j.status === "failed" || j.status === "dead_letter";
    if (jobFilter === "pending") return j.status === "pending" || j.status === "leased";
    if (jobFilter === "completed") return j.status === "completed";
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Clean Aligned Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Processing Pipeline &amp; Audit Log
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-3xl">
            Transactional outbox queue (malware scan, CV extraction, AI rubric evaluation, email delivery, storage purge) and immutable business audit trail.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {canViewAegis && (
            <Link
              href="/pro-admin/aegis"
              className="min-h-[40px] inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:border-orange-400 hover:text-orange-700 transition-colors"
            >
              <ShieldAlert className="h-3.5 w-3.5 text-orange-600" aria-hidden="true" />
              AEGIS Security
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
          {canOperate && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void runWorker()}
              className="min-h-[40px] inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#ff651f] px-4 text-xs font-bold text-black shadow-2xs hover:bg-orange-400 disabled:opacity-50 transition-colors"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              {busy ? "Processing…" : "Process Due Jobs"}
            </button>
          )}
        </div>
      </div>

      {statusMsg && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-950"
        >
          {statusMsg}
        </div>
      )}

      {/* Health Counters */}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        {[
          {
            key: "pending" as const,
            label: "Pending / Running",
            value: counts.pending,
            accent: "border-t-blue-600",
            text: "text-blue-700",
            icon: Clock,
          },
          {
            key: "completed" as const,
            label: "Completed",
            value: counts.completed,
            accent: "border-t-emerald-600",
            text: "text-emerald-700",
            icon: CheckCircle2,
          },
          {
            key: "failed" as const,
            label: "Failed / Dead-Letter",
            value: counts.failed,
            accent: "border-t-red-600",
            text: "text-red-700",
            icon: AlertOctagon,
          },
          {
            key: "all" as const,
            label: "Cancelled",
            value: counts.cancelled,
            accent: "border-t-slate-400",
            text: "text-slate-600",
            icon: Slash,
          },
        ].map((c) => {
          const Icon = c.icon;
          return (
            <button
              key={c.label}
              type="button"
              onClick={() => setJobFilter(jobFilter === c.key ? "all" : c.key)}
              className={`rounded-xl border border-slate-200 border-t-4 ${c.accent} bg-white p-4 text-left hover:bg-slate-50/80 transition-colors`}
            >
              <div className="flex items-center justify-between">
                <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {c.label}
                </p>
                <Icon className={`h-4 w-4 ${c.text}`} aria-hidden="true" />
              </div>
              <p className={`mt-2.5 text-3xl font-extrabold tabular-nums ${c.text}`}>{c.value}</p>
            </button>
          );
        })}
      </div>

      {/* Outbox Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#ff651f]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900">
              Outbox Jobs <span className="font-normal text-slate-500">({visibleJobs.length})</span>
            </h2>
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
            {(["all", "failed", "pending", "completed"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setJobFilter(f)}
                className={`rounded-md px-2.5 py-1 capitalize transition-colors ${
                  jobFilter === f
                    ? "bg-white text-slate-900 shadow-2xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Topic</th>
                <th className="px-4 py-3">Operation Key</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Attempts</th>
                <th className="px-4 py-3">Error</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleJobs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No outbox jobs match this filter.
                  </td>
                </tr>
              ) : (
                visibleJobs.map((j) => (
                  <tr key={j.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {j.topic}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600 max-w-[220px] truncate">
                      {j.operationKey}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-semibold ${
                          j.status === "completed"
                            ? "bg-emerald-50 text-emerald-800"
                            : j.status === "failed" || j.status === "dead_letter"
                              ? "bg-red-50 text-red-800"
                              : "bg-blue-50 text-blue-800"
                        }`}
                      >
                        {j.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-600">
                      {j.attempts}/{j.maxAttempts}
                    </td>
                    <td
                      className="px-4 py-3 text-red-700 max-w-sm truncate"
                      title={j.lastError || ""}
                    >
                      {j.lastError || <span className="text-slate-400">—</span>}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {canOperate && (j.status === "failed" || j.status === "dead_letter") ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void replay(j.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:border-orange-400 hover:text-orange-700 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          Replay
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* AI Intelligence Tool Call Audit (Latest 20 + View All) */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-[#ff651f]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900">
              AI Intelligence Tool Audit{" "}
              <span className="font-normal text-slate-500">
                (Latest {Math.min(20, toolCalls.length)} of {totalToolCalls})
              </span>
            </h2>
          </div>
          <Link
            href="/pro-admin/pipeline/logs?tab=ai_tools"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:border-orange-400 hover:text-orange-700 transition-colors"
          >
            View All ({totalToolCalls})
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Staff User</th>
                <th className="px-4 py-3">Tool</th>
                <th className="px-4 py-3">Rows</th>
                <th className="px-4 py-3">Duration</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Arguments</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {toolCalls.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No AI Intelligence tool calls recorded yet.
                  </td>
                </tr>
              ) : (
                toolCalls.slice(0, 20).map((tc) => (
                  <tr key={tc.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 whitespace-nowrap font-mono text-slate-500">
                      {new Date(tc.createdAt).toLocaleString("en-GB")}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{tc.userName || "Staff"}</td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{tc.toolName}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{tc.rowCount}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600">{tc.durationMs}ms</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold ${
                          tc.status === "ok"
                            ? "bg-emerald-50 text-emerald-800"
                            : "bg-red-50 text-red-800"
                        }`}
                      >
                        {tc.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 max-w-xs truncate">
                      {JSON.stringify(tc.argumentsJson)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Immutable Audit Log (Latest 20 + View All) */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-teal-700" aria-hidden="true" />
            <h2 className="text-sm font-bold text-slate-900">
              Immutable Audit Log{" "}
              <span className="font-normal text-slate-500">
                (Latest {Math.min(20, audits.length)} of {totalAudits})
              </span>
            </h2>
          </div>
          <Link
            href="/pro-admin/pipeline/logs?tab=audit"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:border-orange-400 hover:text-orange-700 transition-colors"
          >
            View All ({totalAudits})
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Metadata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {audits.slice(0, 20).map((a) => (
                <tr key={a.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 whitespace-nowrap font-mono text-slate-500">
                    {new Date(a.createdAt).toLocaleString("en-GB")}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span className="font-semibold text-slate-800">
                      {a.actorName || a.actorRole || "system"}
                    </span>
                    <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600">
                      {a.actorRole || "system"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{a.action}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600">
                    {a.entityType}:{a.entityId}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 max-w-sm truncate">
                    {JSON.stringify(a.metadata)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
