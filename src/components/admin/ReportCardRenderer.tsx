"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Download,
  RefreshCw,
  Printer,
  ExternalLink,
  Pencil,
  Trash2,
  Check,
  X,
  BarChart3,
} from "lucide-react";
import type { ReportSection, ReportSpec } from "@/db/schema";

function SvgChart({ section }: { section: ReportSection }) {
  const series = section.series || [];
  if (series.length === 0) {
    return <p className="text-xs text-slate-500">No chart data available for the selected scope.</p>;
  }

  const maxVal = Math.max(1, ...series.map((s) => s.value));
  const chartType = section.chartType || "bar";

  if (chartType === "pie") {
    const total = Math.max(1, series.reduce((acc, s) => acc + Math.max(0, s.value), 0));
    const palette = ["#ff651f", "#14171a", "#383e45", "#0f766e", "#62696f", "#f59e0b", "#6366f1", "#94a3b8"];
    let cumulative = 0;
    return (
      <div className="flex flex-col sm:flex-row items-center gap-6 py-2">
        <svg viewBox="0 0 120 120" className="h-36 w-36 shrink-0" role="img" aria-label={section.title || "Pie chart"}>
          {series.map((pt, idx) => {
            const val = Math.max(0, pt.value);
            const startAngle = (cumulative / total) * Math.PI * 2 - Math.PI / 2;
            cumulative += val;
            const endAngle = (cumulative / total) * Math.PI * 2 - Math.PI / 2;
            const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
            const x1 = 60 + 52 * Math.cos(startAngle);
            const y1 = 60 + 52 * Math.sin(startAngle);
            const x2 = 60 + 52 * Math.cos(endAngle);
            const y2 = 60 + 52 * Math.sin(endAngle);
            const color = palette[idx % palette.length];
            if (val === total) {
              return <circle key={pt.label} cx="60" cy="60" r="52" fill={color} />;
            }
            if (val === 0) return null;
            return (
              <path
                key={pt.label}
                d={`M60,60 L${x1.toFixed(1)},${y1.toFixed(1)} A52,52 0 ${largeArc},1 ${x2.toFixed(1)},${y2.toFixed(1)} Z`}
                fill={color}
              />
            );
          })}
          <circle cx="60" cy="60" r="24" fill="#ffffff" />
        </svg>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
          {series.map((pt, idx) => (
            <li key={pt.label} className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-xs"
                style={{ backgroundColor: palette[idx % palette.length] }}
              />
              <span className="text-slate-700 truncate max-w-[140px]">{pt.label}</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">{pt.value}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (chartType === "line") {
    const width = 560;
    const height = 170;
    const padX = 24;
    const padY = 20;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2 - 22;
    const pts = series.map((pt, idx) => {
      const x = series.length === 1 ? padX + innerW / 2 : padX + (idx / (series.length - 1)) * innerW;
      const y = padY + innerH - (pt.value / maxVal) * innerH;
      return { x, y, ...pt };
    });
    const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    return (
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full min-w-[360px] h-44" role="img" aria-label={section.title || "Line chart"}>
          <line x1={padX} y1={padY + innerH} x2={width - padX} y2={padY + innerH} stroke="#dfe2e4" />
          <polyline fill="none" stroke="#ff651f" strokeWidth="2.5" points={polyline} />
          {pts.map((p) => (
            <g key={p.label}>
              <circle cx={p.x} cy={p.y} r="4" fill="#14171a" stroke="#ffffff" strokeWidth="1.5" />
              <text x={p.x} y={p.y - 8} textAnchor="middle" fontSize="10" fill="#14171a" fontFamily="var(--font-mono)">
                {p.value}
              </text>
              <text x={p.x} y={height - 6} textAnchor="middle" fontSize="9.5" fill="#62696f">
                {p.label.slice(0, 12)}
              </text>
            </g>
          ))}
        </svg>
      </div>
    );
  }

  // Default: crisp horizontal bar chart (super readable with long department/role labels)
  return (
    <div className="space-y-2.5">
      {series.map((pt) => {
        const pct = Math.max(2, Math.round((pt.value / maxVal) * 100));
        return (
          <div key={pt.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800 truncate pr-3">{pt.label}</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                {pt.value}
                {pt.secondaryValue !== undefined ? ` (${pt.secondaryValue} filled)` : ""}
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-xs bg-slate-100">
              <div
                className="h-full rounded-xs bg-[#ff651f]"
                style={{ width: `${pt.value === 0 ? 0 : pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ReportCardRenderer({
  reportId,
  spec,
  ownerName,
  canManage = true,
  compact = false,
  onUpdated,
  onDeleted,
}: {
  reportId: string;
  spec: ReportSpec;
  ownerName?: string;
  canManage?: boolean;
  compact?: boolean;
  onUpdated?: (nextSpec: ReportSpec) => void;
  onDeleted?: () => void;
}) {
  const [currentSpec, setCurrentSpec] = useState<ReportSpec>(spec);
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState(spec.title);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleRerun = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/v1/pro-admin/intelligence/reports/${reportId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rerun" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Re-run failed.");
      if (json.report?.specJson) {
        setCurrentSpec(json.report.specJson);
        onUpdated?.(json.report.specJson);
        setStatusMsg("Refreshed with latest live data.");
      }
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Failed to re-run.");
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async () => {
    if (titleDraft.trim().length < 2) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/pro-admin/intelligence/reports/${reportId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "rename", title: titleDraft.trim() }),
      });
      const json = await res.json();
      if (res.ok && json.report?.specJson) {
        setCurrentSpec(json.report.specJson);
        onUpdated?.(json.report.specJson);
        setRenaming(false);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/pro-admin/intelligence/reports/${reportId}`, {
        method: "DELETE",
      });
      if (res.ok) onDeleted?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="rounded-md border border-slate-200 bg-white overflow-hidden">
      {/* Header */}
      <div className="border-b border-slate-200 bg-slate-50 px-4 py-3.5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-orange-600 shrink-0" aria-hidden="true" />
            {renaming ? (
              <div className="flex items-center gap-1.5 flex-1">
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="h-8 flex-1 rounded border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRename()}
                  className="p-1.5 rounded bg-slate-900 text-white"
                  aria-label="Save title"
                >
                  <Check className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRenaming(false);
                    setTitleDraft(currentSpec.title);
                  }}
                  className="p-1.5 rounded border border-slate-300 bg-white text-slate-600"
                  aria-label="Cancel rename"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <h3 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                {currentSpec.title}
              </h3>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-600">{currentSpec.summary}</p>
          <p className="mt-1 font-mono text-[10px] uppercase tracking-wider text-slate-500">
            Data as of {new Date(currentSpec.dataAsOf).toLocaleString("en-GB")}
            {currentSpec.filters?.department ? ` · Dept: ${currentSpec.filters.department}` : ""}
            {ownerName ? ` · Shared report · Generated by ${ownerName}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 print:hidden">
          {canManage && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRerun()}
              title="Re-run with fresh scoped data"
              className="inline-flex h-8 items-center gap-1 rounded border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
              Re-run
            </button>
          )}
          <a
            href={`/api/v1/pro-admin/intelligence/reports/${reportId}?format=csv`}
            className="inline-flex h-8 items-center gap-1 rounded border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-8 items-center gap-1 rounded border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => setRenaming(true)}
              title="Rename report"
              className="inline-flex h-8 items-center rounded border border-slate-200 bg-white px-2 text-slate-600 hover:bg-slate-100"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
          {compact && (
            <Link
              href={`/pro-admin/reports/${reportId}`}
              className="inline-flex h-8 items-center gap-1 rounded bg-[#14171a] px-2.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              Full view
              <ExternalLink className="h-3 w-3" />
            </Link>
          )}
          {canManage && onDeleted && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDelete()}
              title="Delete report"
              className="inline-flex h-8 items-center rounded border border-red-200 bg-white px-2 text-red-600 hover:bg-red-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className="border-b border-slate-100 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-900">
          {statusMsg}
        </div>
      )}

      {/* Sections */}
      <div className="p-4 space-y-5">
        {currentSpec.sections.map((sec, idx) => (
          <div key={idx} className="space-y-2.5">
            {sec.title && (
              <h4 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {sec.title}
              </h4>
            )}
            {sec.type === "text" && sec.body && (
              <p className="text-sm text-slate-700 whitespace-pre-wrap">{sec.body}</p>
            )}
            {sec.type === "kpis" && sec.kpis && (
              <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
                {sec.kpis.map((k) => (
                  <div key={k.label} className="rounded border border-slate-200 bg-slate-50/70 p-3">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">{k.label}</p>
                    <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{k.value}</p>
                    {k.sublabel && <p className="text-[11px] text-slate-500">{k.sublabel}</p>}
                  </div>
                ))}
              </div>
            )}
            {sec.type === "chart" && <SvgChart section={sec} />}
            {sec.type === "table" && sec.columns && sec.rows && (
              <div className="overflow-x-auto rounded border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50">
                    <tr>
                      {sec.columns.map((col) => (
                        <th key={col} className="px-3 py-2 font-mono uppercase tracking-wider text-slate-500">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sec.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-50/70">
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="px-3 py-2 text-slate-800">
                            {cell ?? "—"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}
      </div>
    </article>
  );
}
