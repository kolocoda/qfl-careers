"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Search,
  Shield,
  Wrench,
  Download,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  BarChart3,
  Filter,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

interface DailyPoint {
  date: string;
  label: string;
  total: number;
  errors: number;
}

interface BreakdownItem {
  label: string;
  count: number;
}

interface LogsResponse {
  tab: "audit" | "ai_tools";
  total: number;
  limit: number;
  offset: number;
  items: Array<Record<string, unknown>>;
  facets: {
    filters: string[];
    roles: string[];
  };
  analytics: {
    totalScanned: number;
    errorCount: number;
    avgDurationMs: number;
    uniqueCategories: number;
    dailySeries: DailyPoint[];
    topBreakdown: BreakdownItem[];
  };
}

export function AuditLogsExplorerClient({
  initialTab = "audit",
}: {
  initialTab?: "audit" | "ai_tools";
}) {
  const [tab, setTab] = useState<"audit" | "ai_tools">(initialTab);
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [filterVal, setFilterVal] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [limit, setLimit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<LogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        tab,
        limit: String(limit),
        offset: String(offset),
      });
      if (q.trim()) qs.set("q", q.trim());
      if (role) qs.set("role", role);
      if (filterVal) qs.set("filter", filterVal);
      if (status) qs.set("status", status);
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);

      const res = await fetch(`/api/v1/pro-admin/pipeline/logs?${qs.toString()}`);
      if (res.ok) {
        setData((await res.json()) as LogsResponse);
      }
    } finally {
      setLoading(false);
    }
  }, [tab, q, role, filterVal, status, from, to, limit, offset]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 150);
    return () => clearTimeout(t);
  }, [load]);

  const switchTab = (next: "audit" | "ai_tools") => {
    setTab(next);
    setRole("");
    setFilterVal("");
    setStatus("");
    setOffset(0);
    setExpandedId(null);
  };

  const exportCsv = () => {
    if (!data || data.items.length === 0) return;
    const headers =
      tab === "audit"
        ? ["Timestamp", "Actor Role", "Actor Name", "Action", "Entity", "Metadata"]
        : ["Timestamp", "Staff User", "Tool", "Rows", "Duration (ms)", "Status", "Arguments"];
    const esc = (v: unknown) => {
      const s = String(v ?? "").replace(/"/g, '""');
      return `"${/^[=+\-@]/.test(s) ? "'" + s : s}"`;
    };
    const rows = data.items.map((item) =>
      tab === "audit"
        ? [
            item.createdAt,
            item.actorRole || "system",
            item.actorName || "",
            item.action,
            `${item.entityType}:${item.entityId}`,
            JSON.stringify(item.metadata || {}),
          ]
        : [
            item.createdAt,
            item.userName || "Staff",
            item.toolName,
            item.rowCount,
            item.durationMs,
            item.status,
            JSON.stringify(item.argumentsJson || {}),
          ]
    );
    const csv = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `qfl-${tab}-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const dailySeries = data?.analytics.dailySeries || [];
  const maxDaily = Math.max(1, ...dailySeries.map((d) => d.total));
  const topBreakdown = data?.analytics.topBreakdown || [];
  const maxBreak = Math.max(1, ...topBreakdown.map((b) => b.count));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <Link
            href="/pro-admin/pipeline"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Pipeline &amp; Audit Overview
          </Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
            {tab === "audit" ? "Immutable Business Audit Log" : "AI Intelligence Tool Call Audit"}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Search, filter, visualize trends, and export complete historical audit telemetry across the QFL platform.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => switchTab("audit")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all ${
                tab === "audit"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Shield className="h-3.5 w-3.5 text-teal-700" />
              Immutable Audit Log
            </button>
            <button
              type="button"
              onClick={() => switchTab("ai_tools")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all ${
                tab === "ai_tools"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Wrench className="h-3.5 w-3.5 text-orange-600" />
              AI Tool Audit
            </button>
          </div>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!data || data.items.length === 0}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#0b1117] px-3.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Analytics KPIs + Charts */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Matching Records
          </p>
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-slate-900">
            {data?.total ?? 0}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Filtered result total</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {tab === "audit" ? "Unique Actions" : "Unique AI Tools"}
          </p>
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-slate-900">
            {data?.analytics.uniqueCategories ?? 0}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">Distinct categories logged</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {tab === "audit" ? "Security / Governance Events" : "Tool Errors"}
          </p>
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-orange-700">
            {data?.analytics.errorCount ?? 0}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {tab === "audit" ? "Blocks, denials & AEGIS actions" : "Non-OK tool invocations"}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {tab === "audit" ? "Recent Sample Window" : "Avg Tool Latency"}
          </p>
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-emerald-700">
            {tab === "audit"
              ? `${data?.analytics.totalScanned ?? 0}`
              : `${data?.analytics.avgDurationMs ?? 0}ms`}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {tab === "audit" ? "Events analyzed in charts" : "Mean read-only DB query speed"}
          </p>
        </div>
      </div>

      {/* Visual Charts Row */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* 14-Day Activity Volume Bar Chart */}
        <section className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-orange-600" />
              <h2 className="text-sm font-bold text-slate-900">14-Day Activity Volume</h2>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#0b1117]" /> Total events
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#ff651f]" />
                {tab === "audit" ? "Security / Alerts" : "Errors"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-14 gap-1.5 items-end h-36 pt-2">
            {dailySeries.map((pt) => {
              const totalH = Math.max(pt.total > 0 ? 10 : 3, Math.round((pt.total / maxDaily) * 100));
              const errH = pt.errors > 0 ? Math.max(8, Math.round((pt.errors / maxDaily) * 100)) : 0;
              return (
                <div
                  key={pt.date}
                  title={`${pt.label}: ${pt.total} total, ${pt.errors} flagged`}
                  className="flex flex-col items-center gap-1.5 h-full justify-end group"
                >
                  <div className="w-full flex items-end justify-center gap-0.5 h-28">
                    <div
                      style={{ height: `${totalH}%` }}
                      className="w-full max-w-[16px] rounded-t bg-[#0b1117] group-hover:bg-slate-700 transition-all"
                    />
                    {errH > 0 && (
                      <div
                        style={{ height: `${errH}%` }}
                        className="w-full max-w-[8px] rounded-t bg-[#ff651f]"
                      />
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-slate-500 truncate max-w-full">
                    {pt.label.split(" ")[0]}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Top Actions / Tools Breakdown */}
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-slate-900 mb-4">
            {tab === "audit" ? "Top Audited Actions" : "Most Invoked AI Tools"}
          </h2>
          {topBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">No activity recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {topBreakdown.map((b) => (
                <button
                  key={b.label}
                  type="button"
                  onClick={() => {
                    setFilterVal(filterVal === b.label ? "" : b.label);
                    setOffset(0);
                  }}
                  className="w-full text-left group"
                >
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-mono font-medium text-slate-800 truncate pr-2 group-hover:text-orange-700">
                      {b.label}
                    </span>
                    <span className="font-mono font-bold tabular-nums text-slate-700">
                      {b.count}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      style={{ width: `${Math.max(4, Math.round((b.count / maxBreak) * 100))}%` }}
                      className={`h-full rounded-full transition-all ${
                        filterVal === b.label ? "bg-[#ff651f]" : "bg-[#0b1117] group-hover:bg-orange-500"
                      }`}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Search & Filter Toolbar */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setOffset(0);
              }}
              placeholder={
                tab === "audit"
                  ? "Search action, entity ID, actor, or metadata JSON..."
                  : "Search tool name, staff user, or arguments..."
              }
              className="w-full min-h-[38px] rounded-lg border border-slate-300 pl-9 pr-3 text-xs text-slate-900 focus:border-orange-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            {tab === "audit" && (
              <select
                value={role}
                onChange={(e) => {
                  setRole(e.target.value);
                  setOffset(0);
                }}
                aria-label="Filter by role"
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="">All Roles</option>
                {(data?.facets.roles || []).map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            )}

            <select
              value={filterVal}
              onChange={(e) => {
                setFilterVal(e.target.value);
                setOffset(0);
              }}
              aria-label={tab === "audit" ? "Filter by action" : "Filter by tool"}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs max-w-[220px]"
            >
              <option value="">{tab === "audit" ? "All Actions" : "All Tools"}</option>
              {(data?.facets.filters || []).map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>

            {tab === "ai_tools" && (
              <select
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setOffset(0);
                }}
                aria-label="Filter by status"
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="">All Statuses</option>
                <option value="ok">OK</option>
                <option value="error">Error</option>
              </select>
            )}

            <input
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setOffset(0);
              }}
              aria-label="From date"
              className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
            />
            <input
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setOffset(0);
              }}
              aria-label="To date"
              className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
            />

            {(q || role || filterVal || status || from || to) && (
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setRole("");
                  setFilterVal("");
                  setStatus("");
                  setFrom("");
                  setTo("");
                  setOffset(0);
                }}
                className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Results Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 font-semibold uppercase tracking-wider text-slate-500">
              {tab === "audit" ? (
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-4 py-3">Metadata</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              ) : (
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Staff User</th>
                  <th className="px-4 py-3">Tool</th>
                  <th className="px-4 py-3">Rows</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Args</th>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    Loading logs…
                  </td>
                </tr>
              ) : !data || data.items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    No matching logs found for the selected filters.
                  </td>
                </tr>
              ) : (
                data.items.map((item) => {
                  const id = String(item.id);
                  const isOpen = expandedId === id;
                  const payload = tab === "audit" ? item.metadata : item.argumentsJson;
                  return (
                    <>
                      <tr key={id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 whitespace-nowrap font-mono text-slate-500">
                          {new Date(String(item.createdAt)).toLocaleString("en-GB")}
                        </td>
                        {tab === "audit" ? (
                          <>
                            <td className="px-4 py-3">
                              <span className="font-semibold text-slate-800">
                                {String(item.actorName || item.actorRole || "system")}
                              </span>
                              <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600">
                                {String(item.actorRole || "system")}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                              {String(item.action)}
                            </td>
                            <td className="px-4 py-3 font-mono text-slate-600">
                              {String(item.entityType)}:{String(item.entityId)}
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-slate-500 max-w-xs truncate">
                              {JSON.stringify(payload || {})}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-4 py-3 font-medium text-slate-800">
                              {String(item.userName || "Staff")}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                              {String(item.toolName)}
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums">{String(item.rowCount ?? 0)}</td>
                            <td className="px-4 py-3 font-mono tabular-nums text-slate-600">
                              {String(item.durationMs ?? 0)}ms
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`rounded-full px-2 py-0.5 font-semibold ${
                                  item.status === "ok"
                                    ? "bg-emerald-50 text-emerald-800"
                                    : "bg-red-50 text-red-800"
                                }`}
                              >
                                {String(item.status)}
                              </span>
                            </td>
                          </>
                        )}
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {isOpen ? (
                              <>
                                Hide <ChevronUp className="h-3 w-3" />
                              </>
                            ) : (
                              <>
                                Inspect <ChevronDown className="h-3 w-3" />
                              </>
                            )}
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr key={`${id}-exp`} className="bg-slate-50">
                          <td colSpan={7} className="px-5 py-3">
                            <pre className="max-h-60 overflow-auto rounded-lg bg-[#0b1117] p-3 font-mono text-[11px] text-slate-100">
                              {JSON.stringify(payload || {}, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {data && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-600">
            <div className="flex items-center gap-3">
              <span>
                Showing{" "}
                <strong className="text-slate-900">
                  {data.total === 0 ? 0 : offset + 1}–{Math.min(offset + limit, data.total)}
                </strong>{" "}
                of <strong className="text-slate-900">{data.total}</strong>
              </span>
              <select
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setOffset(0);
                }}
                aria-label="Rows per page"
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={offset + limit >= data.total}
                onClick={() => setOffset(offset + limit)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
