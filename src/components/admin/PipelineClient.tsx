"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Play, RotateCcw, Activity, Shield, Wrench } from "lucide-react";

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
  canOperate,
  canViewAegis = false,
}: {
  jobs: OutboxRow[];
  audits: AuditRow[];
  toolCalls?: AiToolCallRow[];
  canOperate: boolean;
  canViewAegis?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const runWorker = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/v1/admin/ops", {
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
      const res = await fetch("/api/v1/admin/ops", {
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

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Processing Pipeline &amp; Audit Log</h1>
          <p className="mt-1 text-sm text-slate-600">
            Transactional outbox queue (malware scan, CV extraction, AI rubric evaluation, email delivery, storage purge) and business audit trail.
            {canViewAegis && (
              <>
                {" "}
                <Link href="/admin/aegis" className="font-semibold text-orange-700 hover:underline">
                  View cyberattack telemetry &amp; blocked IPs in AEGIS Security →
                </Link>
              </>
            )}
          </p>
        </div>
        {canOperate && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void runWorker()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-4 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            Process Due Jobs
          </button>
        )}
      </div>

      {statusMsg && (
        <div role="status" className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm font-medium text-teal-900">
          {statusMsg}
        </div>
      )}

      {/* Health Counters */}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Pending / Running", value: counts.pending, cls: "text-blue-700" },
          { label: "Completed", value: counts.completed, cls: "text-emerald-700" },
          { label: "Failed / Dead-Letter", value: counts.failed, cls: "text-red-700" },
          { label: "Cancelled", value: counts.cancelled, cls: "text-slate-600" },
        ].map((c) => (
          <div key={c.label} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className={`text-2xl font-bold tabular-nums ${c.cls}`}>{c.value}</p>
            <p className="mt-1 text-xs font-semibold text-slate-600">{c.label}</p>
          </div>
        ))}
      </div>

      {/* Outbox Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4">
          <Activity className="h-4 w-4 text-orange-600" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">Outbox Jobs (Latest 100)</h2>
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
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{j.topic}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600">{j.operationKey}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold ${
                        j.status === "completed"
                          ? "bg-emerald-50 text-emerald-800"
                          : j.status === "failed" || j.status === "dead_letter"
                          ? "bg-red-50 text-red-800"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {j.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-slate-600">
                    {j.attempts}/{j.maxAttempts}
                  </td>
                  <td className="px-4 py-2.5 text-red-700 max-w-xs truncate">{j.lastError || "—"}</td>
                  <td className="px-4 py-2.5 text-right">
                    {canOperate && (j.status === "failed" || j.status === "dead_letter") ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void replay(j.id)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        Replay
                      </button>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* AI Intelligence Tool Call Audit */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4">
          <Wrench className="h-4 w-4 text-orange-600" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">AI Intelligence Tool Audit (Latest 80)</h2>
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
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    No AI Intelligence tool calls recorded yet.
                  </td>
                </tr>
              ) : (
                toolCalls.map((tc) => (
                  <tr key={tc.id}>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">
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

      {/* Immutable Audit Log */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4">
          <Shield className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">Immutable Audit Log (Latest 80)</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor Role</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Metadata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {audits.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">
                    {new Date(a.createdAt).toLocaleString("en-GB")}
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">{a.actorRole || "system"}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-900">{a.action}</td>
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
