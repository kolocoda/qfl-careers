"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Search,
  Download,
  RefreshCw,
  CheckSquare,
  Square,
  AlertTriangle,
  ShieldOff,
  SlidersHorizontal,
  ArrowUpRight,
  Users,
} from "lucide-react";

interface AppItem {
  id: string;
  receiptRef: string;
  intakeType: string;
  candidateName: string;
  candidateEmail: string;
  candidateCity: string;
  candidateCountry: string;
  postingId: string;
  postingSlug: string;
  postingTitle: string;
  requisitionId: string | null;
  requisitionRef: string | null;
  stage: string;
  tags: string[];
  assignedReviewerId: string | null;
  assignedReviewerName: string | null;
  aiOptOut: boolean;
  effectiveScore: number | null;
  effectiveTier: string | null;
  overrideScore: number | null;
  flags: string[];
  version: number;
  firstReviewedAt: string | null;
  createdAt: string;
}

interface StaffOption {
  id: string;
  name: string;
  role: string;
}

interface ReqOption {
  id: string;
  reference: string;
  title: string;
}

const STAGES = [
  "new",
  "shortlisted",
  "interview",
  "offer",
  "hired",
  "rejected",
  "declined",
  "withdrawn",
] as const;

function tierBadge(tier: string | null, aiOptOut: boolean) {
  if (aiOptOut || tier === "manual_only") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-300 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
        <ShieldOff className="h-3 w-3" aria-hidden="true" />
        Manual only
      </span>
    );
  }
  switch (tier) {
    case "strong_fit":
      return (
        <span className="inline-flex rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
          Strong Fit
        </span>
      );
    case "potential_fit":
      return (
        <span className="inline-flex rounded-full bg-sky-50 border border-sky-200 px-2.5 py-0.5 text-[11px] font-semibold text-sky-800">
          Potential Fit
        </span>
      );
    case "weak_fit":
      return (
        <span className="inline-flex rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
          Weak Fit
        </span>
      );
    case "needs_review":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-300 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          Needs Review
        </span>
      );
    default:
      return (
        <span className="inline-flex rounded-full bg-slate-50 border border-slate-200 px-2.5 py-0.5 text-[11px] font-medium text-slate-500">
          Unscored
        </span>
      );
  }
}

function stageBadge(stage: string) {
  const styles: Record<string, string> = {
    new: "bg-blue-50 text-blue-800 border-blue-200",
    shortlisted: "bg-teal-50 text-teal-800 border-teal-200",
    interview: "bg-indigo-50 text-indigo-800 border-indigo-200",
    offer: "bg-purple-50 text-purple-800 border-purple-200",
    hired: "bg-emerald-100 text-emerald-900 border-emerald-300",
    rejected: "bg-red-50 text-red-800 border-red-200",
    declined: "bg-slate-100 text-slate-700 border-slate-200",
    withdrawn: "bg-slate-100 text-slate-600 border-slate-200",
  };
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
        styles[stage] || "bg-slate-100 text-slate-700 border-slate-200"
      }`}
    >
      {stage}
    </span>
  );
}

export function ApplicationsInboxClient({
  staffList,
  requisitions,
  canExport,
  canDecide,
}: {
  staffList: StaffOption[];
  requisitions: ReqOption[];
  canExport: boolean;
  canDecide: boolean;
}) {
  const searchParams = useSearchParams();
  const [items, setItems] = useState<AppItem[]>([]);
  const [total, setTotal] = useState(0);
  const [queueCounts, setQueueCounts] = useState({ pending: 0, failed: 0, manual: 0, unscored: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [q, setQ] = useState("");
  const [requisitionId, setRequisitionId] = useState("");
  const [stage, setStage] = useState("");
  const [tier, setTier] = useState("");
  const [needsAttention, setNeedsAttention] = useState(searchParams.get("needsAttention") || "all");
  const [sort, setSort] = useState<"newest" | "score_desc">("newest");

  // Bulk Selection & Actions
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<"assign" | "tag" | "stage">("tag");
  const [bulkReviewerId, setBulkReviewerId] = useState("");
  const [bulkTag, setBulkTag] = useState("");
  const [bulkStage, setBulkStage] = useState<string>("shortlisted");
  const [bulkReason, setBulkReason] = useState("");
  const [bulkStatus, setBulkStatus] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const loadApps = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sp = new URLSearchParams({ intakeType: "application", limit: "50", sort });
      if (q.trim()) sp.set("q", q.trim());
      if (requisitionId) sp.set("requisitionId", requisitionId);
      if (stage) sp.set("stage", stage);
      if (tier) sp.set("tier", tier);
      if (needsAttention && needsAttention !== "all") sp.set("needsAttention", needsAttention);

      const res = await fetch(`/api/v1/admin/applications?${sp.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "Failed to load applications.");
      setItems(data.items || []);
      setTotal(data.total || 0);
      setQueueCounts(data.queueCounts || { pending: 0, failed: 0, manual: 0, unscored: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to fetch applications.");
    } finally {
      setLoading(false);
    }
  }, [q, requisitionId, stage, tier, needsAttention, sort]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadApps();
    }, 150);
    return () => clearTimeout(t);
  }, [loadApps]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (selected.length === items.length && items.length > 0) {
      setSelected([]);
    } else {
      setSelected(items.map((i) => i.id));
    }
  };

  const runBulk = async (previewOnly: boolean) => {
    if (selected.length === 0) return;
    setBulkBusy(true);
    setBulkStatus(null);
    try {
      const payload: Record<string, unknown> = {
        applicationIds: selected,
        action: bulkAction,
        previewOnly,
      };
      if (bulkAction === "assign") payload.reviewerId = bulkReviewerId;
      if (bulkAction === "tag") payload.tag = bulkTag;
      if (bulkAction === "stage") {
        payload.toStage = bulkStage;
        if (bulkReason.trim()) payload.reason = bulkReason.trim();
      }
      const res = await fetch("/api/v1/admin/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "Bulk action failed.");

      if (previewOnly) {
        const excluded = Array.isArray(data.excludedUnreviewedIds) ? data.excludedUnreviewedIds.length : 0;
        setBulkStatus(
          `Preview: ${data.eligibleCount ?? 0} eligible, ${excluded} blocked (unreviewed). Review before applying.`
        );
      } else {
        const results = Array.isArray(data.results) ? data.results : [];
        const okCount = results.filter((r: { ok: boolean }) => r.ok).length;
        const failCount = results.filter((r: { ok: boolean }) => !r.ok).length;
        setBulkStatus(`Applied: ${okCount} succeeded, ${failCount} rejected/failed.`);
        setSelected([]);
        await loadApps();
      }
    } catch (e) {
      setBulkStatus(e instanceof Error ? e.message : "Bulk operation error.");
    } finally {
      setBulkBusy(false);
    }
  };

  const exportUrl = () => {
    const sp = new URLSearchParams({ intakeType: "application" });
    if (requisitionId) sp.set("requisitionId", requisitionId);
    if (stage) sp.set("stage", stage);
    return `/api/v1/admin/exports?${sp.toString()}`;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Applicant inbox</h1>
          <p className="mt-1 text-sm text-slate-600">
            Review applicants for your assigned roles. AI scores are advisory.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadApps()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </button>
          {canExport && (
            <a
              href={exportUrl()}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0b1117] px-4 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </a>
          )}
        </div>
      </div>

      {/* Attention Queue Pills (PRD 7.4) */}
      <div className="attention-tabs flex flex-wrap gap-2">
        {[
          { key: "all", label: "All Applications", count: total },
          { key: "pending", label: "Awaiting First Review", count: queueCounts.pending },
          { key: "manual", label: "Manual / Needs Review", count: queueCounts.manual },
          { key: "unscored", label: "Unscored", count: queueCounts.unscored },
          { key: "failed", label: "Scan Restricted", count: queueCounts.failed },
        ].map((tab) => {
          const active = needsAttention === tab.key;
          return (
            <button
              key={tab.key}
              aria-pressed={active}
              type="button"
              onClick={() => setNeedsAttention(tab.key)}
              className={`min-h-[38px] inline-flex items-center gap-2 rounded-full border px-3.5 text-xs font-semibold transition-colors ${
                active
                  ? "border-orange-600 bg-orange-600 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
                  active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filters Bar */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 rounded-xl border border-slate-200 bg-white p-4">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search applicants"
            placeholder="Search candidate, email, receipt ref, or role..."
            className="w-full min-h-[40px] rounded-lg border border-slate-300 pl-9 pr-3 text-sm text-slate-900 focus:border-orange-600 focus:outline-none"
          />
        </div>
        <select
          aria-label="Filter by requisition"
          value={requisitionId}
          onChange={(e) => setRequisitionId(e.target.value)}
          className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"
        >
          <option value="">All requisitions</option>
          {requisitions.map((r) => (
            <option key={r.id} value={r.id}>
              {r.reference} — {r.title}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by stage"
          value={stage}
          onChange={(e) => setStage(e.target.value)}
          className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"
        >
          <option value="">All stages</option>
          {STAGES.map((s) => (
            <option key={s} value={s}>
              {s.charAt(0).toUpperCase() + s.slice(1)}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <select
            aria-label="Filter by fit tier"
            value={tier}
            onChange={(e) => setTier(e.target.value)}
            className="flex-1 min-h-[40px] rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800"
          >
            <option value="">All tiers</option>
            <option value="strong_fit">Strong Fit</option>
            <option value="potential_fit">Potential Fit</option>
            <option value="weak_fit">Weak Fit</option>
            <option value="needs_review">Needs Review</option>
            <option value="manual_only">Manual Only</option>
          </select>
          <button
            type="button"
            onClick={() => setSort((s) => (s === "newest" ? "score_desc" : "newest"))}
            title="Toggle sort between newest and score (within requisition)"
            className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            {sort === "score_desc" ? "Score" : "Newest"}
          </button>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {canDecide && selected.length > 0 && (
        <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-bold text-slate-900">
              {selected.length} application{selected.length === 1 ? "" : "s"} selected
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={bulkAction}
                onChange={(e) => setBulkAction(e.target.value as "assign" | "tag" | "stage")}
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800"
              >
                <option value="tag">Add tag</option>
                {canDecide && <option value="assign">Assign reviewer</option>}
                {canDecide && <option value="stage">Change stage</option>}
              </select>

              {bulkAction === "tag" && (
                <input
                  type="text"
                  value={bulkTag}
                  onChange={(e) => setBulkTag(e.target.value)}
                  placeholder="e.g. lagos-priority"
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                />
              )}
              {bulkAction === "assign" && (
                <select
                  value={bulkReviewerId}
                  onChange={(e) => setBulkReviewerId(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                >
                  <option value="">Select staff...</option>
                  {staffList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.role})
                    </option>
                  ))}
                </select>
              )}
              {bulkAction === "stage" && (
                <>
                  <select
                    value={bulkStage}
                    onChange={(e) => setBulkStage(e.target.value)}
                    className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                  >
                    {STAGES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={bulkReason}
                    onChange={(e) => setBulkReason(e.target.value)}
                    placeholder="Reason (required for rejected)"
                    className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs w-56"
                  />
                </>
              )}

              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void runBulk(true)}
                className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Preview
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void runBulk(false)}
                className="min-h-[38px] rounded-lg bg-orange-600 px-3.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
              >
                Apply
              </button>
            </div>
          </div>
          {bulkStatus && <p className="text-xs font-medium text-slate-800">{bulkStatus}</p>}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className={`applicant-table ${canDecide ? "" : "no-select"} w-full text-left text-sm`}>
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                {canDecide && (
                  <th className="px-4 py-3 w-10">
                    <button
                      type="button"
                      aria-label="Select all visible applications"
                      aria-pressed={selected.length > 0 && selected.length === items.length}
                      onClick={toggleSelectAll}
                      className="text-slate-500 hover:text-slate-900"
                    >
                      {selected.length > 0 && selected.length === items.length ? (
                        <CheckSquare className="h-4 w-4 text-orange-600" />
                      ) : (
                        <Square className="h-4 w-4" />
                      )}
                      <span className="sm:hidden">Select all</span>
                    </button>
                  </th>
                )}
                <th className="px-4 py-3">Candidate</th>
                <th className="px-4 py-3">Role / Requisition</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3">Advisory Score</th>
                <th className="px-4 py-3">Reviewer</th>
                <th className="px-4 py-3">Received</th>
                <th className="px-4 py-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={canDecide ? 8 : 7} className="px-5 py-10 text-center text-sm text-slate-500">
                    Loading applications...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={canDecide ? 8 : 7} className="px-5 py-12 text-center">
                    <Users className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
                    <p className="mt-2 text-sm font-semibold text-slate-700">No applications match these filters.</p>
                    <p className="text-xs text-slate-500">
                      Only applications inside your assigned requisitions are shown.
                    </p>
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const isSel = selected.includes(item.id);
                  return (
                    <tr key={item.id} className={isSel ? "bg-orange-50/40" : "hover:bg-slate-50/70"}>
                      {canDecide && (
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            aria-label={`Select ${item.candidateName}`}
                            aria-pressed={isSel}
                            onClick={() => toggleSelect(item.id)}
                            className="text-slate-500 hover:text-slate-900"
                          >
                            {isSel ? (
                              <CheckSquare className="h-4 w-4 text-orange-600" />
                            ) : (
                              <Square className="h-4 w-4" />
                            )}
                          </button>
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <Link
                          href={`/admin/applications/${item.id}`}
                          className="font-semibold text-slate-900 hover:text-orange-700"
                        >
                          {item.candidateName}
                        </Link>
                        <p className="text-xs text-slate-500">{item.candidateEmail}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className="font-mono text-[10px] text-slate-400">{item.receiptRef}</span>
                          {item.flags.includes("prompt_injection_flagged") && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              Injection Flag
                            </span>
                          )}
                          {item.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-800">{item.postingTitle}</p>
                        <p className="font-mono text-xs text-slate-500">{item.requisitionRef || "Unlinked"}</p>
                      </td>
                      <td className="px-4 py-3">{stageBadge(item.stage)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-bold tabular-nums text-slate-900">
                            {item.effectiveScore !== null ? `${item.effectiveScore}/100` : "—"}
                          </span>
                          {item.overrideScore !== null && (
                            <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-bold text-teal-900">
                              Human
                            </span>
                          )}
                        </div>
                        <div className="mt-1">{tierBadge(item.effectiveTier, item.aiOptOut)}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <span className="sm:hidden">Reviewer · </span>{item.assignedReviewerName || <span className="text-slate-400">Unassigned</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                        <span className="sm:hidden">Received · </span>{new Date(item.createdAt).toLocaleDateString("en-GB", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/admin/applications/${item.id}`}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 hover:border-orange-400 hover:text-orange-700"
                        >
                          Review
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
