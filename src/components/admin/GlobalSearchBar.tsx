"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  Search,
  X,
  Clock,
  ArrowRight,
  CornerDownLeft,
  Terminal,
  User,
  FileText,
  Briefcase,
  BookOpen,
  Sparkles,
  Loader2,
  Trash2,
} from "lucide-react";
import type { SearchGroup, SearchGroupType, SearchResultItem } from "@/services/search-service";

interface RecentSearch {
  id: string;
  query: string;
  createdAt: string;
}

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
  const parts = text.split(regex);
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-xs bg-orange-100 px-0.5 font-semibold text-slate-900">
        {part}
      </mark>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function groupIcon(type: SearchGroupType) {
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

export function GlobalSearchBar({
  compact = false,
  canViewCv = true,
}: {
  compact?: boolean;
  canViewCv?: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [recent, setRecent] = useState<RecentSearch[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);

  const flatItems = useMemo(() => {
    const list: Array<{ groupType: SearchGroupType; item: SearchResultItem }> = [];
    for (const g of groups) {
      for (const item of g.items) {
        list.push({ groupType: g.type, item });
      }
    }
    return list;
  }, [groups]);

  const loadRecent = useCallback(async () => {
    try {
      const res = await fetch("/api/search/history", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setRecent(data.items || []);
      }
    } catch {
      // ignore non-fatal history load errors
    }
  }, []);

  const runSearch = useCallback(async (q: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const sp = new URLSearchParams({ q, limit: "5" });
      const res = await fetch(`/api/search?${sp.toString()}`, {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message || "Search failed.");
      }
      const data = await res.json();
      setGroups(data.groups || []);
      setActiveIndex(data.groups?.length ? 0 : -1);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Unable to search right now.");
      setGroups([]);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  // Debounced live search (200ms)
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      void runSearch(query);
    }, query.trim() ? 200 : 0);
    return () => clearTimeout(timer);
  }, [query, open, runSearch]);

  // Global keyboard shortcuts: Cmd/Ctrl+K and "/" when no input is focused
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
        void loadRecent();
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        const isEditable =
          tag === "input" ||
          tag === "textarea" ||
          tag === "select" ||
          Boolean(target?.isContentEditable);
        if (!isEditable) {
          e.preventDefault();
          inputRef.current?.focus();
          setOpen(true);
          void loadRecent();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loadRecent]);

  // Close on outside click
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  const persistHistory = (q: string) => {
    if (q.trim().length < 2) return;
    void fetch("/api/search/history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: q.trim() }),
    });
  };

  const navigateToItem = (item: SearchResultItem) => {
    if (query.trim().length >= 2) persistHistory(query);
    setOpen(false);
    inputRef.current?.blur();
    router.push(item.href);
  };

  const navigateToAllResults = (qText?: string) => {
    const finalQ = (qText ?? query).trim();
    if (finalQ.length >= 2) persistHistory(finalQ);
    setOpen(false);
    inputRef.current?.blur();
    router.push(`/pro-admin/search?q=${encodeURIComponent(finalQ)}`);
  };

  const removeHistoryItem = async (e: React.MouseEvent, id?: string) => {
    e.stopPropagation();
    const url = id ? `/api/search/history?id=${encodeURIComponent(id)}` : "/api/search/history";
    const res = await fetch(url, { method: "DELETE" });
    if (res.ok) {
      const data = await res.json();
      setRecent(data.items || []);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      inputRef.current?.blur();
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatItems.length);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? flatItems.length - 1 : prev - 1));
      }
      return;
    }

    // Tab jumps between groups inside the dropdown
    if (e.key === "Tab" && open && groups.length > 1) {
      e.preventDefault();
      const groupStarts: number[] = [];
      let cursor = 0;
      for (const g of groups) {
        groupStarts.push(cursor);
        cursor += g.items.length;
      }
      const curGroupIdx = groupStarts.reduce(
        (acc, start, idx) => (activeIndex >= start ? idx : acc),
        0
      );
      const nextGroupIdx = e.shiftKey
        ? (curGroupIdx - 1 + groupStarts.length) % groupStarts.length
        : (curGroupIdx + 1) % groupStarts.length;
      setActiveIndex(groupStarts[nextGroupIdx]);
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (activeIndex >= 0 && flatItems[activeIndex]) {
        navigateToItem(flatItems[activeIndex].item);
      } else if (query.trim()) {
        navigateToAllResults();
      }
    }
  };

  const listboxId = compact ? "qfl-mobile-search-listbox" : "qfl-global-search-listbox";
  const activeOptionId =
    activeIndex >= 0 && flatItems[activeIndex]
      ? `${listboxId}-opt-${flatItems[activeIndex].groupType}-${flatItems[activeIndex].item.id}`
      : undefined;

  let runningIdx = -1;

  return (
    <div
      ref={containerRef}
      className={`relative ${compact ? "w-full" : "flex-1 min-w-[160px] max-w-[260px] xl:max-w-sm ml-2"}`}
    >
      <div className="relative flex items-center">
        <Search
          className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
          aria-label="Universal recruitment search"
          value={query}
          onFocus={() => {
            setOpen(true);
            void loadRecent();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            canViewCv
              ? "Search applicants, CVs, jobs, or type a command…"
              : "Search applicants, jobs, or type a command…"
          }
          className="w-full h-9 rounded border border-slate-200 bg-slate-50 pl-9 pr-16 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-orange-500 focus:bg-white focus:outline-none"
        />
        <div className="absolute right-2 flex items-center gap-1">
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-600" aria-hidden="true" />}
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-flex items-center rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500">
              ⌘K
            </kbd>
          )}
        </div>
      </div>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Search results"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-[75vh] overflow-y-auto rounded-md border border-slate-200 bg-white shadow-xl sm:min-w-[460px]"
        >
          {/* Recent searches when query is empty */}
          {!query.trim() && recent.length > 0 && (
            <div className="border-b border-slate-100 p-2">
              <div className="flex items-center justify-between px-2 py-1">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Recent searches
                </span>
                <button
                  type="button"
                  onClick={(e) => void removeHistoryItem(e)}
                  className="text-[11px] font-medium text-slate-400 hover:text-slate-700"
                >
                  Clear all
                </button>
              </div>
              <div className="space-y-0.5">
                {recent.slice(0, 5).map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setQuery(r.query);
                        inputRef.current?.focus();
                      }}
                      className="flex flex-1 items-center gap-2 text-left truncate"
                    >
                      <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                      <span className="truncate">{r.query}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove "${r.query}" from recent searches`}
                      onClick={(e) => void removeHistoryItem(e, r.id)}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Error state */}
          {error && (
            <div role="alert" className="p-4 text-xs text-red-700 bg-red-50">
              {error}
            </div>
          )}

          {/* Grouped results */}
          {!error && groups.length > 0 && (
            <div className="divide-y divide-slate-100">
              {groups.map((group) => {
                const Icon = groupIcon(group.type);
                return (
                  <div key={group.type} className="p-2">
                    <div className="flex items-center justify-between px-2 py-1">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        <Icon className="h-3 w-3 text-slate-400" aria-hidden="true" />
                        {group.label}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 tabular-nums">
                        {group.total}
                      </span>
                    </div>
                    <div className="mt-0.5 space-y-0.5">
                      {group.items.map((item) => {
                        runningIdx += 1;
                        const idx = runningIdx;
                        const isActive = idx === activeIndex;
                        const optId = `${listboxId}-opt-${group.type}-${item.id}`;
                        return (
                          <button
                            key={`${group.type}-${item.id}`}
                            id={optId}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() => navigateToItem(item)}
                            className={`w-full rounded px-2.5 py-2 text-left transition-colors ${
                              isActive ? "bg-orange-50/90 text-slate-900" : "hover:bg-slate-50 text-slate-800"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13px] font-medium truncate">
                                {highlightMatch(item.title, query)}
                              </span>
                              {item.badge && (
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                                    item.badgeTone === "open"
                                      ? "bg-emerald-50 text-emerald-800"
                                      : item.badgeTone === "accent"
                                      ? "bg-orange-100 text-orange-900"
                                      : item.badgeTone === "info"
                                      ? "bg-indigo-50 text-indigo-800"
                                      : "bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11.5px] text-slate-500 truncate">
                              {highlightMatch(item.subtitle, query)}
                            </p>
                            {item.snippet && (
                              <p className="mt-1 line-clamp-2 rounded bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-600 border-l-2 border-orange-400">
                                {highlightMatch(item.snippet, query)}
                              </p>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Empty state */}
          {!error && !loading && query.trim() && groups.length === 0 && (
            <div className="px-4 py-8 text-center">
              <p className="text-sm font-medium text-slate-800">
                No matching records for &ldquo;{query.trim()}&rdquo;
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Search only displays applicants, CVs, and requisitions within your assigned scope.
              </p>
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <div className="hidden sm:flex items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <CornerDownLeft className="h-3 w-3" /> Open
              </span>
              <span>↑↓ Navigate</span>
              <span>Tab Group</span>
              <span>Esc Close</span>
            </div>
            {query.trim() ? (
              <button
                type="button"
                onClick={() => navigateToAllResults()}
                className="ml-auto inline-flex items-center gap-1 font-semibold text-orange-700 hover:underline"
              >
                See all results for &ldquo;{query.trim()}&rdquo;
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigateToAllResults("")}
                className="ml-auto inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900"
              >
                Open full search
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
