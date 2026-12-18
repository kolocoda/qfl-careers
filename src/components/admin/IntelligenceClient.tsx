"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import {
  BrainCircuit,
  Plus,
  Send,
  Square,
  Search,
  Pin,
  Trash2,
  Pencil,
  Check,
  X,
  ChevronDown,
  ChevronRight,
  Sparkles,
  BarChart3,
  AlertTriangle,
  Info,
  AlertCircle,
  Download,
  RefreshCw,
  Wrench,
  Eye,
} from "lucide-react";
import type { PlatformInsightItem, ReportSpec, StoredToolCall } from "@/db/schema";
import { ReportCardRenderer } from "./ReportCardRenderer";

interface ModelOption {
  id: string;
  providerModelId: string;
  displayName: string;
  description: string;
  inputPricePer1mUsd: number;
  outputPricePer1mUsd: number;
  contextWindow: number;
}

interface ConvSummary {
  id: string;
  userId: string;
  title: string;
  modelId: string;
  pinned: boolean;
  archived: boolean;
  ownerName: string;
  updatedAt: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  toolCallsJson?: StoredToolCall[];
  attachedReport?: { id: string; specJson: ReportSpec } | null;
  modelId?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  totalCostUsd?: number;
  createdAt?: string;
}

interface SavedInsight {
  id: string;
  scheduleType: string;
  scopeSummary: string;
  summaryText: string;
  insightsJson: PlatformInsightItem[];
  createdAt: string;
}

interface UsageDashboard {
  enforceLimits: boolean;
  totals: {
    todayCostUsd: number;
    todayTokens: number;
    last7dCostUsd: number;
    last7dTokens: number;
    last30dCostUsd: number;
    last30dTokens: number;
    allTimeCostUsd: number;
    allTimeTokens: number;
    allTimeCalls: number;
  };
  byUser: Array<{
    userId: string;
    name: string;
    email: string;
    role: string;
    totalTokens: number;
    totalCostUsd: number;
    calls: number;
    lastActive: string | null;
  }>;
  byModel: Array<{ modelId: string; tokens: number; costUsd: number; calls: number }>;
  byFeature: Array<{ feature: string; tokens: number; costUsd: number; calls: number }>;
  dailyTrend: Array<{ day: string; tokens: number; costUsd: number }>;
  topConversations: Array<{
    conversationId: string;
    title: string;
    userName: string;
    tokens: number;
    costUsd: number;
  }>;
}

const STARTER_PROMPTS = [
  "Summarise this week's hiring pipeline",
  "Which requisitions have no applications?",
  "Show applicant drop-off by stage",
  "Build a report of applications per department for Q4 with a bar chart",
];

function groupByRecency(convs: ConvSummary[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400_000;
  const startOf7d = startOfToday - 7 * 86400_000;

  const buckets: Record<string, ConvSummary[]> = {
    Pinned: [],
    Today: [],
    Yesterday: [],
    "Previous 7 days": [],
    Older: [],
  };

  for (const c of convs) {
    if (c.pinned) {
      buckets.Pinned.push(c);
      continue;
    }
    const ts = new Date(c.updatedAt).getTime();
    if (ts >= startOfToday) buckets.Today.push(c);
    else if (ts >= startOfYesterday) buckets.Yesterday.push(c);
    else if (ts >= startOf7d) buckets["Previous 7 days"].push(c);
    else buckets.Older.push(c);
  }
  return Object.entries(buckets).filter(([, list]) => list.length > 0);
}

/**
 * Clean, zero-dependency Markdown renderer supporting headings, bold/italic/inline-code,
 * fenced code blocks, bullet lists, blockquotes, and GFM tables.
 */
function SimpleMarkdown({ content }: { content: string }) {
  const lines = content.split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;

  const renderInline = (text: string) => {
    const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g);
    return parts.map((p, idx) => {
      if (p.startsWith("`") && p.endsWith("`")) {
        return (
          <code key={idx} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[12px] text-slate-900">
            {p.slice(1, -1)}
          </code>
        );
      }
      if (p.startsWith("**") && p.endsWith("**")) {
        return (
          <strong key={idx} className="font-semibold text-slate-900">
            {p.slice(2, -2)}
          </strong>
        );
      }
      if (p.startsWith("*") && p.endsWith("*")) {
        return <em key={idx}>{p.slice(1, -1)}</em>;
      }
      return <span key={idx}>{p}</span>;
    });
  };

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <pre
          key={blocks.length}
          className="overflow-x-auto rounded border border-slate-200 bg-[#14171a] p-3 font-mono text-xs text-slate-100"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>
      );
      continue;
    }

    // Markdown table
    if (line.trim().startsWith("|") && i + 1 < lines.length && lines[i + 1].trim().startsWith("|") && lines[i + 1].includes("---")) {
      const headers = line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((s) => s.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(
          lines[i]
            .trim()
            .replace(/^\||\|$/g, "")
            .split("|")
            .map((s) => s.trim())
        );
        i++;
      }
      blocks.push(
        <div key={blocks.length} className="overflow-x-auto rounded border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50">
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx} className="px-3 py-2 font-mono uppercase text-slate-500">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-slate-800">
                      {renderInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    if (line.startsWith("### ")) {
      blocks.push(
        <h4 key={blocks.length} className="text-sm font-semibold text-slate-900 pt-1">
          {renderInline(line.slice(4))}
        </h4>
      );
      i++;
      continue;
    }
    if (line.startsWith("## ")) {
      blocks.push(
        <h3 key={blocks.length} className="text-base font-semibold text-slate-900 pt-1">
          {renderInline(line.slice(3))}
        </h3>
      );
      i++;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith("> ")) {
      blocks.push(
        <blockquote
          key={blocks.length}
          className="border-l-2 border-orange-400 bg-slate-50 px-3 py-2 text-xs text-slate-600"
        >
          {renderInline(line.trim().slice(2))}
        </blockquote>
      );
      i++;
      continue;
    }

    // Bullet list
    if (line.trim().startsWith("- ") || line.trim().startsWith("* ")) {
      const items: string[] = [];
      while (i < lines.length && (lines[i].trim().startsWith("- ") || lines[i].trim().startsWith("* "))) {
        items.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <ul key={blocks.length} className="list-disc pl-5 space-y-1 text-sm text-slate-800">
          {items.map((it, idx) => (
            <li key={idx}>{renderInline(it)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    blocks.push(
      <p key={blocks.length} className="text-sm leading-relaxed text-slate-800">
        {renderInline(line)}
      </p>
    );
    i++;
  }

  return <div className="space-y-2.5">{blocks}</div>;
}

export function IntelligenceClient({
  initialModels,
  currentUserId,
  canViewAllConversations,
  canViewAllUsage,
  hasOpenAiKey,
}: {
  initialModels: ModelOption[];
  currentUserId: string;
  canViewAllConversations: boolean;
  canViewAllUsage: boolean;
  hasOpenAiKey: boolean;
}) {
  const [activeTab, setActiveTab] = useState<"chat" | "insights" | "usage">("chat");
  const [models] = useState<ModelOption[]>(initialModels);
  const [selectedModelId, setSelectedModelId] = useState<string>(initialModels[0]?.id || "sol");

  // Conversations & History Rail
  const [conversations, setConversations] = useState<ConvSummary[]>([]);
  const [historySearch, setHistorySearch] = useState("");
  const [viewAllStaff, setViewAllStaff] = useState(false);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [convUsage, setConvUsage] = useState({ totalTokens: 0, totalCostUsd: 0 });
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // Streaming & Composer
  const [prompt, setPrompt] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [liveTools, setLiveTools] = useState<Array<{ toolName: string; summary: string; rowCount: number; durationMs: number }>>([]);
  const [chatError, setChatError] = useState<string | null>(null);
  const [quotaWarning, setQuotaWarning] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);

  // User Monthly Usage
  const [monthlyUsage, setMonthlyUsage] = useState<{ monthlyTokens: number; monthlyCostUsd: number }>({
    monthlyTokens: 0,
    monthlyCostUsd: 0,
  });

  // Insights Tab
  const [insights, setInsights] = useState<SavedInsight[]>([]);
  const [insightsBusy, setInsightsBusy] = useState(false);

  // Admin Usage Tab
  const [usageDashboard, setUsageDashboard] = useState<UsageDashboard | null>(null);
  const [usageSort, setUsageSort] = useState<"cost" | "tokens" | "name">("cost");

  const loadMonthlyUsage = useCallback(async () => {
    const res = await fetch("/api/v1/pro-admin/intelligence/usage?scope=me", { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setMonthlyUsage({ monthlyTokens: d.monthlyTokens || 0, monthlyCostUsd: d.monthlyCostUsd || 0 });
      if (d.allowance?.warningMessage) setQuotaWarning(d.allowance.warningMessage);
    }
  }, []);

  const loadConversations = useCallback(async () => {
    const sp = new URLSearchParams();
    if (viewAllStaff) sp.set("all", "true");
    if (historySearch.trim()) sp.set("q", historySearch.trim());
    const res = await fetch(`/api/v1/pro-admin/intelligence/conversations?${sp.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setConversations(d.conversations || []);
    }
  }, [viewAllStaff, historySearch]);

  const openConversation = useCallback(async (id: string) => {
    setActiveConvId(id);
    setChatError(null);
    const res = await fetch(`/api/v1/pro-admin/intelligence/conversations/${id}`, { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setMessages(d.messages || []);
      setConvUsage(d.usage || { totalTokens: 0, totalCostUsd: 0 });
      if (d.conversation?.modelId) setSelectedModelId(d.conversation.modelId);
    }
  }, []);

  const loadInsights = useCallback(async () => {
    const res = await fetch("/api/v1/pro-admin/intelligence/insights", { cache: "no-store" });
    if (res.ok) {
      const d = await res.json();
      setInsights(d.insights || []);
    }
  }, []);

  const loadUsageDashboard = useCallback(async () => {
    if (!canViewAllUsage) return;
    const res = await fetch("/api/v1/pro-admin/intelligence/usage?scope=admin", { cache: "no-store" });
    if (res.ok) {
      setUsageDashboard(await res.json());
    }
  }, [canViewAllUsage]);

  useEffect(() => {
    void loadConversations();
    void loadMonthlyUsage();
  }, [loadConversations, loadMonthlyUsage]);

  useEffect(() => {
    if (activeTab === "insights") void loadInsights();
    if (activeTab === "usage") void loadUsageDashboard();
  }, [activeTab, loadInsights, loadUsageDashboard]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, liveTools]);

  const startNewChat = () => {
    abortRef.current?.abort();
    setActiveConvId(null);
    setMessages([]);
    setConvUsage({ totalTokens: 0, totalCostUsd: 0 });
    setLiveTools([]);
    setChatError(null);
  };

  const handleSend = async (customText?: string) => {
    const text = (customText ?? prompt).trim();
    if (!text || streaming) return;

    setChatError(null);
    setPrompt("");
    setStreaming(true);
    setLiveTools([]);

    let convId = activeConvId;
    try {
      if (!convId) {
        const createRes = await fetch("/api/v1/pro-admin/intelligence/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ modelId: selectedModelId }),
        });
        const createJson = await createRes.json();
        if (!createRes.ok) throw new Error(createJson?.error?.message || "Could not start conversation.");
        convId = createJson.conversation.id;
        setActiveConvId(convId);
      }

      const tempUserId = `tmp_u_${Date.now()}`;
      const tempAsstId = `tmp_a_${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        { id: tempUserId, role: "user", content: text },
        { id: tempAsstId, role: "assistant", content: "" },
      ]);

      const controller = new AbortController();
      abortRef.current = controller;

      const res = await fetch(`/api/v1/pro-admin/intelligence/conversations/${convId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: text, modelId: selectedModelId }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error?.message || `Request failed (${res.status})`);
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("Empty streaming response.");
      const decoder = new TextDecoder();
      let buffer = "";
      let currentEvent = "message";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim();
            continue;
          }
          if (!line.startsWith("data:")) continue;
          let payload: Record<string, unknown>;
          try {
            payload = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }

          if (currentEvent === "warning" && payload.message) {
            setQuotaWarning(String(payload.message));
          } else if (currentEvent === "tool") {
            setLiveTools((prev) => [
              ...prev,
              {
                toolName: String(payload.toolName || ""),
                summary: String(payload.summary || ""),
                rowCount: Number(payload.rowCount || 0),
                durationMs: Number(payload.durationMs || 0),
              },
            ]);
          } else if (currentEvent === "delta" && payload.text) {
            const chunk = String(payload.text);
            setMessages((prev) =>
              prev.map((m) => (m.id === tempAsstId ? { ...m, content: m.content + chunk } : m))
            );
          } else if (currentEvent === "error") {
            setChatError(String(payload.message || "AI generation error."));
          } else if (currentEvent === "done") {
            const doneUsage = payload.usage as { totalTokens?: number; totalCostUsd?: number } | undefined;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAsstId
                  ? {
                      ...m,
                      id: String(payload.messageId || tempAsstId),
                      toolCallsJson: (payload.toolCalls as StoredToolCall[]) || [],
                      attachedReport: (payload.attachedReport as { id: string; specJson: ReportSpec } | null) || null,
                      totalCostUsd: doneUsage?.totalCostUsd ?? 0,
                    }
                  : m
              )
            );
            if (doneUsage) {
              setConvUsage((prev) => ({
                totalTokens: prev.totalTokens + (doneUsage.totalTokens || 0),
                totalCostUsd: Number((prev.totalCostUsd + (doneUsage.totalCostUsd || 0)).toFixed(6)),
              }));
            }
          }
        }
      }

      await Promise.all([loadConversations(), loadMonthlyUsage()]);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setChatError(e instanceof Error ? e.message : "Failed to send message.");
      }
    } finally {
      setStreaming(false);
      setLiveTools([]);
      abortRef.current = null;
    }
  };

  const handleConvPatch = async (id: string, patch: Record<string, unknown>) => {
    await fetch(`/api/v1/pro-admin/intelligence/conversations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    await loadConversations();
  };

  const handleConvDelete = async (id: string) => {
    await fetch(`/api/v1/pro-admin/intelligence/conversations/${id}`, { method: "DELETE" });
    if (activeConvId === id) startNewChat();
    await loadConversations();
  };

  const handleGenerateInsights = async () => {
    setInsightsBusy(true);
    try {
      await fetch("/api/v1/pro-admin/intelligence/insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleType: "on_demand" }),
      });
      await loadInsights();
    } finally {
      setInsightsBusy(false);
    }
  };

  const groupedConvs = groupByRecency(conversations);
  const selectedModel = models.find((m) => m.id === selectedModelId) || models[0];

  const sortedUsers = usageDashboard
    ? [...usageDashboard.byUser].sort((a, b) => {
        if (usageSort === "tokens") return b.totalTokens - a.totalTokens;
        if (usageSort === "name") return a.name.localeCompare(b.name);
        return b.totalCostUsd - a.totalCostUsd;
      })
    : [];

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1>Intelligence</h1>
          <p className="text-sm text-slate-600">
            Read-only recruitment analyst powered by Sol, Terra &amp; Luna — private per-user chat history with shared team reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] text-slate-700 tabular-nums">
            Used this month: <strong>{monthlyUsage.monthlyTokens.toLocaleString()}</strong> tokens ($
            {monthlyUsage.monthlyCostUsd.toFixed(4)})
          </span>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="attention-tabs flex items-center gap-5" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "chat"}
          aria-pressed={activeTab === "chat"}
          onClick={() => setActiveTab("chat")}
          className="inline-flex items-center gap-2 font-medium"
        >
          <BrainCircuit className="h-4 w-4" />
          Analyst Chat
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "insights"}
          aria-pressed={activeTab === "insights"}
          onClick={() => setActiveTab("insights")}
          className="inline-flex items-center gap-2 font-medium"
        >
          <Sparkles className="h-4 w-4" />
          Platform Insights
        </button>
        {canViewAllUsage && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "usage"}
            aria-pressed={activeTab === "usage"}
            onClick={() => setActiveTab("usage")}
            className="inline-flex items-center gap-2 font-medium"
          >
            <BarChart3 className="h-4 w-4" />
            AI Usage &amp; Cost
          </button>
        )}
      </div>

      {quotaWarning && (
        <div role="status" className="rounded border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900">
          {quotaWarning}
        </div>
      )}

      {!hasOpenAiKey && activeTab === "chat" && (
        <div className="rounded border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600 flex items-center justify-between gap-2">
          <span>
            <strong className="text-slate-900">Local tool-preview mode:</strong> Set{" "}
            <code className="font-mono bg-slate-100 px-1">OPENAI_API_KEY</code> in{" "}
            <code className="font-mono bg-slate-100 px-1">.env.local</code> for live Sol, Terra &amp; Luna streaming. Database tools, shared reports, and insights are active now.
          </span>
        </div>
      )}

      {/* TAB 1: CHATGPT-STYLE ANALYST */}
      {activeTab === "chat" && (
        <div className="grid gap-4 lg:grid-cols-[270px_minmax(0,1fr)] min-h-[68vh]">
          {/* Left History Rail */}
          <aside className="rounded-md border border-slate-200 bg-white flex flex-col max-h-[74vh]">
            <div className="p-3 border-b border-slate-200 space-y-2">
              <button
                type="button"
                onClick={startNewChat}
                className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded bg-orange-600 px-3 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                New chat
              </button>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search history…"
                  className="w-full h-8 rounded border border-slate-200 bg-slate-50 pl-8 pr-2.5 text-xs text-slate-800"
                />
              </div>
              {canViewAllConversations && (
                <label className="flex items-center gap-2 text-[11px] text-slate-600 pt-0.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={viewAllStaff}
                    onChange={(e) => setViewAllStaff(e.target.checked)}
                  />
                  <Eye className="h-3 w-3 text-slate-400" />
                  Audit all staff chats
                </label>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-3">
              {groupedConvs.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-slate-400">
                  No conversations yet. Ask a question to begin.
                </p>
              ) : (
                groupedConvs.map(([groupLabel, list]) => (
                  <div key={groupLabel} className="space-y-1">
                    <p className="px-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {groupLabel}
                    </p>
                    {list.map((c) => {
                      const active = c.id === activeConvId;
                      return (
                        <div
                          key={c.id}
                          className={`group flex items-center gap-1 rounded px-2 py-1.5 text-xs ${
                            active ? "bg-slate-100 text-slate-950 font-semibold" : "text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          {renamingId === c.id ? (
                            <div className="flex flex-1 items-center gap-1">
                              <input
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                className="h-6 flex-1 rounded border border-slate-300 bg-white px-1.5 text-xs"
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  await handleConvPatch(c.id, { title: renameDraft });
                                  setRenamingId(null);
                                }}
                                className="p-0.5 text-emerald-700"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingId(null)}
                                className="p-0.5 text-slate-400"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => void openConversation(c.id)}
                                className="flex-1 truncate text-left"
                              >
                                <span className="truncate block">{c.title}</span>
                                {viewAllStaff && (
                                  <span className="text-[10px] font-normal text-slate-400">{c.ownerName}</span>
                                )}
                              </button>
                              {c.userId === currentUserId && (
                                <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    title={c.pinned ? "Unpin" : "Pin"}
                                    onClick={() => void handleConvPatch(c.id, { pinned: !c.pinned })}
                                    className={`p-1 rounded hover:bg-slate-200 ${c.pinned ? "text-orange-600" : "text-slate-400"}`}
                                  >
                                    <Pin className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Rename"
                                    onClick={() => {
                                      setRenamingId(c.id);
                                      setRenameDraft(c.title);
                                    }}
                                    className="p-1 rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Delete"
                                    onClick={() => void handleConvDelete(c.id)}
                                    className="p-1 rounded text-slate-400 hover:bg-red-50 hover:text-red-600"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </aside>

          {/* Main Thread Panel */}
          <section className="rounded-md border border-slate-200 bg-white flex flex-col max-h-[74vh]">
            {/* Chat Header: Sol / Terra Model Selector + Live Token/Cost Indicator */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <label htmlFor="qfl-model-select" className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                  Model
                </label>
                <select
                  id="qfl-model-select"
                  value={selectedModelId}
                  onChange={(e) => {
                    setSelectedModelId(e.target.value);
                    if (activeConvId) void handleConvPatch(activeConvId, { modelId: e.target.value });
                  }}
                  className="h-8 rounded border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName} ({m.providerModelId})
                    </option>
                  ))}
                </select>
                {selectedModel && (
                  <span className="hidden md:inline text-[11px] text-slate-500 truncate max-w-xs">
                    {selectedModel.description}
                  </span>
                )}
              </div>

              <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                Chat: <strong>{convUsage.totalTokens.toLocaleString()}</strong> tok · ${convUsage.totalCostUsd.toFixed(4)}
              </div>
            </div>

            {/* Messages Thread */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
              {messages.length === 0 ? (
                <div className="max-w-2xl mx-auto py-8 space-y-6">
                  <div className="text-center space-y-2">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md bg-[#14171a] text-[#ff651f]">
                      <BrainCircuit className="h-5 w-5" />
                    </div>
                    <h2 className="text-lg font-semibold text-slate-900">Ask QFL Intelligence</h2>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Query live recruitment data, inspect bottlenecks, search CVs within your permissions, or build shared exportable reports using Sol, Terra, or Luna.
                    </p>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {STARTER_PROMPTS.map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => void handleSend(sp)}
                        className="rounded border border-slate-200 bg-slate-50/70 p-3 text-left text-xs font-medium text-slate-800 hover:border-orange-400 hover:bg-orange-50/40"
                      >
                        {sp}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-2 ${msg.role === "user" ? "items-end" : "items-start"}`}
                  >
                    <div
                      className={`max-w-[92%] sm:max-w-[85%] rounded-md px-4 py-3 ${
                        msg.role === "user"
                          ? "bg-[#14171a] text-white text-sm"
                          : "border border-slate-200 bg-white text-slate-900 w-full"
                      }`}
                    >
                      {msg.role === "user" ? (
                        <p className="whitespace-pre-wrap text-sm">{msg.content}</p>
                      ) : (
                        <div className="space-y-3">
                          {msg.content ? (
                            <SimpleMarkdown content={msg.content} />
                          ) : (
                            <span className="text-xs text-slate-400">Analysing scoped data…</span>
                          )}

                          {/* Inline AI Report Card */}
                          {msg.attachedReport && (
                            <div className="pt-2">
                              <ReportCardRenderer
                                reportId={msg.attachedReport.id}
                                spec={msg.attachedReport.specJson}
                                compact
                              />
                            </div>
                          )}

                          {/* Collapsible "How I got this" tool audit breakdown */}
                          {msg.toolCallsJson && msg.toolCallsJson.length > 0 && (
                            <details className="rounded border border-slate-200 bg-slate-50 text-xs">
                              <summary className="flex cursor-pointer items-center gap-1.5 px-3 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                                <Wrench className="h-3.5 w-3.5 text-orange-600" />
                                How I got this ({msg.toolCallsJson.length} read-only tool
                                {msg.toolCallsJson.length === 1 ? "" : "s"})
                              </summary>
                              <ul className="divide-y divide-slate-200 border-t border-slate-200 px-3 py-1">
                                {msg.toolCallsJson.map((tc) => (
                                  <li key={tc.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                      <span className="font-mono font-semibold text-slate-900">{tc.toolName}</span>
                                      {tc.summary && <span className="ml-2 text-slate-600">— {tc.summary}</span>}
                                    </div>
                                    <span className="font-mono text-[10px] text-slate-500">
                                      {tc.rowCount} rows · {tc.durationMs}ms · {tc.status}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}

              {/* Live streaming tool activity pill */}
              {streaming && liveTools.length > 0 && (
                <div className="rounded border border-orange-200 bg-orange-50/70 px-3 py-2 text-xs text-slate-800 space-y-1">
                  {liveTools.map((t, idx) => (
                    <div key={idx} className="flex items-center justify-between font-mono text-[11px]">
                      <span>Tool: {t.toolName} — {t.summary}</span>
                      <span>{t.durationMs}ms</span>
                    </div>
                  ))}
                </div>
              )}

              {chatError && (
                <div role="alert" className="rounded border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                  {chatError}
                </div>
              )}
              <div ref={threadEndRef} />
            </div>

            {/* Composer */}
            {activeConvId && conversations.find((c) => c.id === activeConvId && c.userId !== currentUserId) ? (
              <div className="border-t border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 flex items-center justify-between gap-2">
                <span>
                  <strong>Read-only audit view</strong> — chat history is segmented per admin user. Start your own chat to continue prompting.
                </span>
                <button
                  type="button"
                  onClick={startNewChat}
                  className="shrink-0 rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  New chat
                </button>
              </div>
            ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="border-t border-slate-200 p-3 bg-slate-50/70"
            >
              <div className="flex items-end gap-2">
                <textarea
                  rows={2}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder="Ask about applicants, requisitions, drop-off, CVs, or request a report with a chart…"
                  className="flex-1 resize-none rounded border border-slate-300 bg-white p-2.5 text-sm text-slate-900"
                />
                {streaming ? (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="h-10 inline-flex items-center gap-1.5 rounded bg-slate-900 px-4 text-xs font-semibold text-white"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Stop
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!prompt.trim()}
                    className="h-10 inline-flex items-center gap-1.5 rounded bg-orange-600 px-4 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send
                  </button>
                )}
              </div>
            </form>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: PLATFORM INSIGHTS */}
      {activeTab === "insights" && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white p-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Automated Recruitment Health Insights</h2>
              <p className="text-xs text-slate-600">
                Scans your scoped funnel, stalled applications, zero-applicant requisitions, POS interest trends, and delivery failures.
              </p>
            </div>
            <button
              type="button"
              disabled={insightsBusy}
              onClick={() => void handleGenerateInsights()}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded bg-orange-600 px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${insightsBusy ? "animate-spin" : ""}`} />
              Generate Insights Now
            </button>
          </div>

          {insights.length === 0 ? (
            <div className="rounded-md border border-slate-200 bg-white p-10 text-center space-y-3">
              <Sparkles className="mx-auto h-7 w-7 text-slate-300" />
              <p className="text-sm font-semibold text-slate-800">No saved insights yet</p>
              <p className="text-xs text-slate-500">Click &ldquo;Generate Insights Now&rdquo; to create and save your first snapshot.</p>
            </div>
          ) : (
            <div className="space-y-6">
              {insights.map((run) => (
                <section key={run.id} className="rounded-md border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{run.summaryText}</p>
                      <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                        {run.scheduleType.replace("_", " ")} · {new Date(run.createdAt).toLocaleString("en-GB")}
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-3 p-4 sm:grid-cols-2">
                    {run.insightsJson.map((item) => {
                      const SevIcon =
                        item.severity === "critical"
                          ? AlertCircle
                          : item.severity === "warning"
                          ? AlertTriangle
                          : Info;
                      const sevCls =
                        item.severity === "critical"
                          ? "border-red-200 bg-red-50/40"
                          : item.severity === "warning"
                          ? "border-amber-200 bg-amber-50/40"
                          : "border-slate-200 bg-slate-50/40";
                      return (
                        <div key={item.id} className={`rounded border p-4 space-y-2 ${sevCls}`}>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <SevIcon className="h-4 w-4 shrink-0 text-slate-700" />
                              <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                            </div>
                            {item.metric && (
                              <span className="rounded bg-white border border-slate-200 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 shrink-0">
                                {item.metric}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{item.explanation}</p>
                          <Link
                            href={item.linkHref}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 hover:underline"
                          >
                            {item.linkLabel} →
                          </Link>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: ADMIN AI USAGE & COST DASHBOARD */}
      {activeTab === "usage" && canViewAllUsage && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Organisation AI Usage &amp; Spend Ledger</h2>
              <p className="text-xs text-slate-600">
                Append-only token &amp; USD cost tracking computed at call time from the AI Models registry.
                {usageDashboard && (
                  <span className="ml-2 font-mono font-semibold text-slate-800">
                    Quota Enforcement: {usageDashboard.enforceLimits ? "ON" : "OFF (Dry-Run)"}
                  </span>
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadUsageDashboard()}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
              <a
                href="/api/v1/pro-admin/intelligence/usage?format=csv"
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded bg-[#14171a] px-3.5 text-xs font-semibold text-white"
              >
                <Download className="h-3.5 w-3.5" />
                Export Usage CSV
              </a>
            </div>
          </div>

          {usageDashboard ? (
            <>
              <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
                {[
                  { label: "Today", cost: usageDashboard.totals.todayCostUsd, tok: usageDashboard.totals.todayTokens },
                  { label: "Last 7 Days", cost: usageDashboard.totals.last7dCostUsd, tok: usageDashboard.totals.last7dTokens },
                  { label: "Last 30 Days", cost: usageDashboard.totals.last30dCostUsd, tok: usageDashboard.totals.last30dTokens },
                  { label: "All Time", cost: usageDashboard.totals.allTimeCostUsd, tok: usageDashboard.totals.allTimeTokens },
                ].map((c) => (
                  <div key={c.label} className="rounded-md border border-slate-200 bg-white p-4">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">{c.label}</p>
                    <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">
                      ${c.cost.toFixed(4)}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                      {c.tok.toLocaleString()} tokens
                    </p>
                  </div>
                ))}
              </div>

              {/* By Model & By Feature */}
              <div className="grid gap-4 lg:grid-cols-2">
                <section className="rounded-md border border-slate-200 bg-white p-4 space-y-3">
                  <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Spend by Model
                  </h3>
                  {usageDashboard.byModel.length === 0 ? (
                    <p className="text-xs text-slate-500">No usage events recorded yet.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 text-xs">
                      {usageDashboard.byModel.map((m) => (
                        <li key={m.modelId} className="py-2 flex items-center justify-between">
                          <span className="font-semibold uppercase text-slate-900">{m.modelId}</span>
                          <span className="font-mono text-slate-700 tabular-nums">
                            {m.calls} calls · {m.tokens.toLocaleString()} tok · <strong>${m.costUsd.toFixed(4)}</strong>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="rounded-md border border-slate-200 bg-white p-4 space-y-3">
                  <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Spend by Feature
                  </h3>
                  {usageDashboard.byFeature.length === 0 ? (
                    <p className="text-xs text-slate-500">No usage events recorded yet.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 text-xs">
                      {usageDashboard.byFeature.map((f) => (
                        <li key={f.feature} className="py-2 flex items-center justify-between">
                          <span className="font-semibold capitalize text-slate-900">{f.feature}</span>
                          <span className="font-mono text-slate-700 tabular-nums">
                            {f.calls} calls · {f.tokens.toLocaleString()} tok · <strong>${f.costUsd.toFixed(4)}</strong>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>

              {/* Daily Trend */}
              {usageDashboard.dailyTrend.length > 0 && (
                <section className="rounded-md border border-slate-200 bg-white p-4 space-y-3">
                  <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Daily Token &amp; Cost Trend (30 Days)
                  </h3>
                  <div className="space-y-1.5">
                    {usageDashboard.dailyTrend.slice(-14).map((d) => {
                      const maxTok = Math.max(1, ...usageDashboard.dailyTrend.map((x) => x.tokens));
                      return (
                        <div key={d.day} className="grid grid-cols-[90px_1fr_140px] items-center gap-3 text-xs">
                          <span className="font-mono text-slate-500">{d.day}</span>
                          <div className="h-2.5 rounded-xs bg-slate-100 overflow-hidden">
                            <div
                              className="h-full bg-[#ff651f]"
                              style={{ width: `${Math.max(2, Math.round((d.tokens / maxTok) * 100))}%` }}
                            />
                          </div>
                          <span className="font-mono text-right text-slate-700 tabular-nums">
                            {d.tokens.toLocaleString()} · ${d.costUsd.toFixed(4)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Sortable User Usage Table */}
              <section className="rounded-md border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">Usage by Staff Member</h3>
                  <select
                    aria-label="Sort staff usage"
                    value={usageSort}
                    onChange={(e) => setUsageSort(e.target.value as "cost" | "tokens" | "name")}
                    className="h-8 rounded border border-slate-300 bg-white px-2 text-xs"
                  >
                    <option value="cost">Sort: Highest Cost</option>
                    <option value="tokens">Sort: Highest Tokens</option>
                    <option value="name">Sort: Name</option>
                  </select>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50">
                      <tr>
                        <th className="px-4 py-2.5">User</th>
                        <th className="px-4 py-2.5">Role</th>
                        <th className="px-4 py-2.5">Calls</th>
                        <th className="px-4 py-2.5">Total Tokens</th>
                        <th className="px-4 py-2.5">Total Cost (USD)</th>
                        <th className="px-4 py-2.5">Last Active</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sortedUsers.map((u) => (
                        <tr key={u.userId}>
                          <td className="px-4 py-2.5">
                            <p className="font-semibold text-slate-900">{u.name}</p>
                            <p className="text-slate-500">{u.email}</p>
                          </td>
                          <td className="px-4 py-2.5 font-mono uppercase text-slate-600">{u.role}</td>
                          <td className="px-4 py-2.5 font-mono tabular-nums">{u.calls}</td>
                          <td className="px-4 py-2.5 font-mono tabular-nums">{u.totalTokens.toLocaleString()}</td>
                          <td className="px-4 py-2.5 font-mono font-semibold tabular-nums">
                            ${u.totalCostUsd.toFixed(4)}
                          </td>
                          <td className="px-4 py-2.5 text-slate-500">
                            {u.lastActive ? new Date(u.lastActive).toLocaleString("en-GB") : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : (
            <p className="text-sm text-slate-500">Loading AI usage dashboard…</p>
          )}
        </div>
      )}
    </div>
  );
}
