"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Search,
  ArrowUpRight,
  SlidersHorizontal,
  Loader2,
  Terminal,
  User,
  FileText,
  Briefcase,
  BookOpen,
  Sparkles,
} from "lucide-react";
import type { SearchGroup, SearchGroupType, SearchResponsePayload } from "@/services/search-service";

const TABS: Array<{ key: "all" | SearchGroupType; label: string }> = [
  { key: "all", label: "All" },
  { key: "applicants", label: "Applicants" },
  { key: "cvs", label: "CVs" },
  { key: "jobs", label: "Jobs" },
  { key: "catalogue", label: "Catalogue" },
  { key: "pos_interest", label: "POS Interest" },
];

function highlightMatch(text: string, query: string) {
  const clean = query.trim();
  if (!clean || !text) return text;
  const terms = Array.from(
    new Set(
      clean
        .split(/\s+/)
        .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .filter((t) => t.length >= 2)
    )
  );
  if (terms.length === 0) return text;
  const regex = new RegExp(`(${terms.join("|")})`, "gi");
  return text.split(regex).map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-xs bg-orange-100 px-0.5 font-semibold text-slate-900">
        {part}
      </mark>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function typeIcon(type: SearchGroupType) {
  switch (type) {
    case "quick_menu":
      return Terminal;
    case "applicants":
      return User;
    case "cvs":
      return FileText;
    case "jobs":
      return Briefcase;
    case "catalogue":
      return BookOpen;
    case "pos_interest":
      return Sparkles;
  }
}

export function SearchResultsClient({
  departments,
  canViewCv = true,
  canViewPosInterest = true,
}: {
  departments: string[];
  canViewCv?: boolean;
  canViewPosInterest?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const visibleTabs = TABS.filter((t) => {
    if (t.key === "cvs" && !canViewCv) return false;
    if (t.key === "pos_interest" && !canViewPosInterest) return false;
    return true;
  });

  const allowedTypeKeys = new Set(visibleTabs.map((t) => t.key));
  const sanitizeTypeParam = (raw: string | null): "all" | SearchGroupType => {
    const candidate = (raw as "all" | SearchGroupType) || "all";
    return allowedTypeKeys.has(candidate) ? candidate : "all";
  };

  const [q, setQ] = useState(searchParams.get("q") || "");
  const [activeType, setActiveType] = useState<"all" | SearchGroupType>(
    sanitizeTypeParam(searchParams.get("type"))
  );
  const [sort, setSort] = useState<"relevance" | "recency">(
    searchParams.get("sort") === "recency" ? "recency" : "relevance"
  );
  const [status, setStatus] = useState(searchParams.get("status") || "");
  const [department, setDepartment] = useState(searchParams.get("department") || "");
  const [from, setFrom] = useState(searchParams.get("from") || "");
  const [to, setTo] = useState(searchParams.get("to") || "");

  const [data, setData] = useState<SearchResponsePayload | null>(null);
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const syncUrl = useCallback(
    (next: {
      q: string;
      type: string;
      sort: string;
      status: string;
      department: string;
      from: string;
      to: string;
    }) => {
      const sp = new URLSearchParams();
      if (next.q.trim()) sp.set("q", next.q.trim());
      if (next.type && next.type !== "all") sp.set("type", next.type);
      if (next.sort !== "relevance") sp.set("sort", next.sort);
      if (next.status) sp.set("status", next.status);
      if (next.department) sp.set("department", next.department);
      if (next.from) sp.set("from", next.from);
      if (next.to) sp.set("to", next.to);
      router.replace(`/pro-admin/search?${sp.toString()}`, { scroll: false });
    },
    [router]
  );

  const fetchResults = useCallback(
    async (cursor = 0, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams({
          q,
          limit: activeType === "all" ? "10" : "25",
          cursor: String(cursor),
          sort,
        });
        if (activeType !== "all") sp.set("types", activeType);
        if (status) sp.set("status", status);
        if (department) sp.set("department", department);
        if (from) sp.set("from", from);
        if (to) sp.set("to", to);
        if (!append && q.trim().length >= 2) sp.set("saveHistory", "true");

        const res = await fetch(`/api/search?${sp.toString()}`, { cache: "no-store" });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message || "Search request failed.");
        setData(json);
        if (append) {
          setGroups((prev) => {
            const byType = new Map(prev.map((g) => [g.type, { ...g, items: [...g.items] }]));
            for (const g of json.groups || []) {
              const existing = byType.get(g.type);
              if (existing) {
                const seen = new Set(existing.items.map((i) => i.id));
                for (const item of g.items) {
                  if (!seen.has(item.id)) existing.items.push(item);
                }
                existing.total = g.total;
              } else {
                byType.set(g.type, g);
              }
            }
            return Array.from(byType.values());
          });
        } else {
          setGroups(json.groups || []);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load search results.");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [q, activeType, sort, status, department, from, to]
  );

  // Sync URL when URL params change from external navigation
  useEffect(() => {
    setQ(searchParams.get("q") || "");
    const raw = (searchParams.get("type") as "all" | SearchGroupType) || "all";
    const allowed =
      raw === "cvs" && !canViewCv
        ? "all"
        : raw === "pos_interest" && !canViewPosInterest
          ? "all"
          : raw;
    setActiveType(allowed);
  }, [searchParams, canViewCv, canViewPosInterest]);

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchResults(0, false);
    }, 150);
    return () => clearTimeout(t);
  }, [fetchResults]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    syncUrl({ q, type: activeType, sort, status, department, from, to });
    void fetchResults(0, false);
  };

  const tabCount = (key: "all" | SearchGroupType) => {
    if (!data) return 0;
    if (key === "all") return data.totalResults;
    return data.counts[key] ?? 0;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1>Universal Search</h1>
        <p className="text-sm text-slate-600">
          Full-text search across{" "}
          {[
            "applicants",
            canViewCv ? "CVs" : null,
            "job requisitions",
            "catalogue profiles",
            canViewPosInterest ? "POS interest" : null,
          ]
            .filter(Boolean)
            .join(", ")}{" "}
          within your permissions.
        </p>
      </div>

      {/* Search Bar & Filters */}
      <form
        onSubmit={handleSubmit}
        className="rounded-md border border-slate-200 bg-white p-4 space-y-3"
      >
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search applicants, CV text, REQ reference, or profile…"
              className="w-full min-h-[40px] rounded border border-slate-300 pl-9 pr-3 text-sm text-slate-900"
            />
          </div>
          <button
            type="submit"
            className="min-h-[40px] rounded bg-orange-600 px-5 text-sm font-semibold text-white"
          >
            Search
          </button>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <select
            aria-label="Filter by department"
            value={department}
            onChange={(e) => {
              setDepartment(e.target.value);
              syncUrl({ q, type: activeType, sort, status, department: e.target.value, from, to });
            }}
            className="min-h-[38px] rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
          >
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status or stage"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              syncUrl({ q, type: activeType, sort, status: e.target.value, department, from, to });
            }}
            className="min-h-[38px] rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
          >
            <option value="">Any status / stage</option>
            <option value="open">Open</option>
            <option value="draft">Draft</option>
            <option value="new">New</option>
            <option value="shortlisted">Shortlisted</option>
            <option value="interview">Interview</option>
            <option value="offer">Offer</option>
            <option value="hired">Hired</option>
            <option value="rejected">Rejected</option>
          </select>

          <input
            type="date"
            aria-label="From date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              syncUrl({ q, type: activeType, sort, status, department, from: e.target.value, to });
            }}
            className="min-h-[38px] rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
          />

          <input
            type="date"
            aria-label="To date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              syncUrl({ q, type: activeType, sort, status, department, from, to: e.target.value });
            }}
            className="min-h-[38px] rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
          />

          <button
            type="button"
            onClick={() => {
              const nextSort = sort === "relevance" ? "recency" : "relevance";
              setSort(nextSort);
              syncUrl({ q, type: activeType, sort: nextSort, status, department, from, to });
            }}
            className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            Sort: {sort === "relevance" ? "Relevance" : "Recency"}
          </button>
        </div>
      </form>

      {/* Type Tabs */}
      <div className="attention-tabs flex flex-wrap" role="tablist" aria-label="Result categories">
        {visibleTabs.map((tab) => {
          const active = activeType === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              aria-pressed={active}
              onClick={() => {
                setActiveType(tab.key);
                syncUrl({ q, type: tab.key, sort, status, department, from, to });
              }}
              className="inline-flex items-center gap-2 font-medium"
            >
              <span>{tab.label}</span>
              <span className="rounded px-1.5 py-0.5 text-[11px] tabular-nums">
                {tabCount(tab.key)}
              </span>
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Results */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-orange-600" />
          Searching scoped records…
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-md border border-slate-200 bg-white p-10 text-center">
          <p className="text-sm font-semibold text-slate-800">
            {q.trim() ? `No results found for "${q.trim()}"` : "Enter a keyword to search across the workspace"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Try searching by applicant name, CV skill, REQ reference (e.g. QFL-010), or department.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => {
            const Icon = typeIcon(group.type);
            return (
              <section key={group.type} className="rounded-md border border-slate-200 bg-white overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Icon className="h-4 w-4 text-slate-500" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-slate-900">{group.label}</h2>
                  </div>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    Showing {group.items.length} of {group.total}
                  </span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {group.items.map((item) => (
                    <li key={`${group.type}-${item.id}`} className="hover:bg-slate-50/70">
                      <Link
                        href={item.href}
                        className="flex items-start justify-between gap-4 px-4 py-3.5"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">
                              {highlightMatch(item.title, q)}
                            </span>
                            {item.badge && (
                              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700">
                                {item.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600">{highlightMatch(item.subtitle, q)}</p>
                          {item.snippet && (
                            <p className="mt-1.5 rounded border-l-2 border-orange-500 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700">
                              {highlightMatch(item.snippet, q)}
                            </p>
                          )}
                        </div>
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 mt-1" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}

          {data?.nextCursor !== null && data?.nextCursor !== undefined && (
            <div className="text-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void fetchResults(data.nextCursor!, true)}
                className="min-h-[40px] inline-flex items-center gap-2 rounded border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                Load more results
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
