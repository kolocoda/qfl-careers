"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  CheckCheck,
  Inbox,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import type {
  NotificationCategory,
  NotificationsSummary,
  StaffNotificationItem,
} from "@/services/notifications-service";

const CHANNEL_NAME = "qfl_staff_session_sync";

function formatRelativeOrWat(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Lagos",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date) + " WAT"
  );
}

function broadcastUnreadCount(unreadCount: number) {
  if (typeof BroadcastChannel === "undefined") return;
  const bc = new BroadcastChannel(CHANNEL_NAME);
  bc.postMessage({ type: "notifications_updated", unreadCount });
  bc.close();
}

export function NotificationsClient({ initial }: { initial: NotificationsSummary }) {
  const router = useRouter();
  const [data, setData] = useState<NotificationsSummary>(initial);
  const [category, setCategory] = useState<"all" | NotificationCategory>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadNotifications = useCallback(
    async (nextCategory: "all" | NotificationCategory, nextUnreadOnly: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          category: nextCategory,
          unreadOnly: String(nextUnreadOnly),
          limit: "80",
        });
        const res = await fetch(`/api/v1/pro-admin/notifications?${params.toString()}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error("Unable to refresh notifications.");
        }
        const json = (await res.json()) as NotificationsSummary;
        setData(json);
        broadcastUnreadCount(json.unreadCount);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load notifications.");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const handleCategoryChange = (nextCat: "all" | NotificationCategory) => {
    setCategory(nextCat);
    void loadNotifications(nextCat, unreadOnly);
  };

  const handleUnreadToggle = () => {
    const next = !unreadOnly;
    setUnreadOnly(next);
    void loadNotifications(category, next);
  };

  const handleMarkAllRead = async () => {
    setBusyAction(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/pro-admin/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark_all_read" }),
      });
      if (!res.ok) throw new Error("Failed to mark notifications as read.");
      const json = (await res.json()) as { unreadCount: number };
      setData((prev) => ({
        ...prev,
        unreadCount: json.unreadCount,
        countsByCategory: { all: 0, applicant: 0, job: 0, security: 0 },
        items: prev.items.map((item) => ({ ...item, isRead: true })),
      }));
      broadcastUnreadCount(json.unreadCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update notifications.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleOpenItem = async (item: StaffNotificationItem) => {
    if (!item.isRead) {
      setData((prev) => ({
        ...prev,
        items: prev.items.map((i) => (i.key === item.key ? { ...i, isRead: true } : i)),
        unreadCount: Math.max(0, prev.unreadCount - 1),
      }));
      fetch("/api/v1/pro-admin/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark_read", keys: [item.key] }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { unreadCount?: number } | null) => {
          if (typeof j?.unreadCount === "number") {
            broadcastUnreadCount(j.unreadCount);
          }
        })
        .catch(() => {});
    }
    router.push(item.href);
  };

  const categoryLabels: Record<"all" | NotificationCategory, string> = {
    all: "All",
    applicant: "Applicants",
    job: "Pipeline & Jobs",
    security: "AEGIS Security",
  };

  const tabs: Array<"all" | NotificationCategory> = ["all", ...data.availableCategories];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs uppercase tracking-wider text-slate-500">
            Workspace Inbox
          </p>
          <h1 className="text-2xl font-semibold text-slate-900 mt-1">Notifications Center</h1>
          <p className="text-sm text-slate-600">
            Live activity scoped to your permissions: incoming applications, pipeline failures, and security incidents (last 30 days).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadNotifications(category, unreadOnly)}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleMarkAllRead}
            disabled={busyAction || data.unreadCount === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-orange-600 px-3 text-xs font-semibold text-slate-950 hover:bg-orange-500 disabled:opacity-50"
          >
            <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Mark all as read
          </button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {tabs.map((tab) => {
            const active = category === tab;
            const badge = data.countsByCategory[tab];
            return (
              <button
                key={tab}
                type="button"
                onClick={() => handleCategoryChange(tab)}
                aria-pressed={active}
                className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span>{categoryLabels[tab]}</span>
                {badge > 0 && (
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                      active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={handleUnreadToggle}
            className="h-4 w-4 rounded border-slate-300"
          />
          Unread only ({data.unreadCount})
        </label>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {data.items.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
          <Bell className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {unreadOnly ? "No unread notifications" : "You’re all caught up"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {unreadOnly
              ? "Switch off the unread filter to inspect earlier activity from the last 30 days."
              : "New applications, pipeline alerts, and permitted security incidents will appear here automatically."}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
          {data.items.map((item) => {
            const Icon =
              item.category === "security"
                ? ShieldAlert
                : item.category === "job"
                  ? Activity
                  : Inbox;

            const iconBg =
              item.severity === "critical"
                ? "bg-red-50 text-red-700 border-red-200"
                : item.severity === "warning"
                  ? "bg-amber-50 text-amber-800 border-amber-200"
                  : "bg-slate-50 text-slate-700 border-slate-200";

            const sevBadge =
              item.severity === "critical"
                ? "bg-red-100 text-red-800"
                : item.severity === "warning"
                  ? "bg-amber-100 text-amber-900"
                  : "bg-slate-100 text-slate-700";

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => void handleOpenItem(item)}
                className={`flex w-full items-start gap-3.5 px-4 py-4 text-left transition-colors hover:bg-slate-50 ${
                  !item.isRead ? "bg-orange-50/35" : "bg-white"
                }`}
              >
                <span
                  className={`mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${iconBg}`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {!item.isRead && (
                      <span
                        className="h-2 w-2 rounded-full bg-orange-600 shrink-0"
                        title="Unread"
                        aria-label="Unread"
                      />
                    )}
                    <p className="text-sm font-semibold text-slate-900 truncate">{item.title}</p>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${sevBadge}`}
                    >
                      {item.severity}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{item.summary}</p>
                </div>

                <span
                  className="shrink-0 font-mono text-[11px] text-slate-500"
                  title={item.createdAt}
                >
                  {formatRelativeOrWat(item.createdAt)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
