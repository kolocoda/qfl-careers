"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  ChevronDown,
  Clock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
} from "lucide-react";
import type { AdminCapabilities } from "@/lib/admin-capabilities";
import type { StaffSession } from "@/lib/auth";

export interface TopbarAegisState {
  status: "Secure" | "Elevated" | "Under Attack" | "Degraded";
  reason: string;
  headline: string;
  activeThreats5m: number;
  checkedAt: string;
}

interface TopbarStatusPayload {
  session: {
    effectiveExpiresAt: string;
    absoluteExpiresAt: string;
    remainingMs: number;
    idleRemainingMs: number;
    absoluteRemainingMs: number;
    boundedBy: "idle" | "absolute";
    idleTimeoutMs: number;
    serverNow: string;
  };
  notifications: {
    unreadCount: number;
  };
  aegis?: TopbarAegisState;
}

type BroadcastMessage =
  | { type: "session_refreshed"; payload: TopbarStatusPayload["session"] }
  | { type: "notifications_updated"; unreadCount?: number }
  | { type: "logout" };

const CHANNEL_NAME = "qfl_staff_session_sync";

function formatCountdown(ms: number, compact = false): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec > 3600) {
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return compact
      ? `${hours}h${String(mins).padStart(2, "0")}m`
      : `${hours}h ${String(mins).padStart(2, "0")}m: ${String(secs).padStart(2, "0")}s`;
  }
  const displaySec = Math.min(3599, totalSec);
  const mins = Math.floor(displaySec / 60);
  const secs = displaySec % 60;
  return compact
    ? `${String(mins).padStart(2, "0")}m:${String(secs).padStart(2, "0")}s`
    : `${String(mins).padStart(2, "0")} Mins: ${String(secs).padStart(2, "0")} Sec`;
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function TopBarControls({
  session,
  caps,
  onLogout,
  compact = false,
}: {
  session: StaffSession;
  caps: AdminCapabilities;
  onLogout: () => Promise<void> | void;
  compact?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const fallbackExpiresIso = session.sessionExpiresAt ?? new Date(Date.now() + 60 * 60_000).toISOString();
  const initialBoundedBy = session.sessionBoundedBy ?? "idle";
  const initialIdleTimeoutMs = session.sessionIdleTimeoutMs ?? 60 * 60_000;

  // Monotonic deadline tracking so client clock skew cannot corrupt countdown
  const initialRemaining = useMemo(
    () => Math.max(0, new Date(fallbackExpiresIso).getTime() - Date.now()),
    [fallbackExpiresIso]
  );
  const anchorRef = useRef<{ remainingMs: number; perfNow: number }>({
    remainingMs: initialRemaining,
    perfNow: typeof performance !== "undefined" ? performance.now() : 0,
  });

  const [remainingMs, setRemainingMs] = useState<number>(initialRemaining);
  const [boundedBy, setBoundedBy] = useState<"idle" | "absolute">(initialBoundedBy);
  const [idleTimeoutMs, setIdleTimeoutMs] = useState<number>(initialIdleTimeoutMs);
  const [refreshing, setRefreshing] = useState(false);
  const [justRefreshed, setJustRefreshed] = useState(false);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [aegis, setAegis] = useState<TopbarAegisState | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const menuRef = useRef<HTMLDivElement>(null);
  const lastThresholdRef = useRef<"normal" | "amber" | "red" | "expired">("normal");
  const lastAegisStatusRef = useRef<string | null>(null);
  const lastPollAtRef = useRef<number>(0);

  const syncTiming = useCallback(
    (newRemainingMs: number, newBoundedBy: "idle" | "absolute", newIdleTimeoutMs?: number) => {
      const clamped = Math.max(0, newRemainingMs);
      anchorRef.current = {
        remainingMs: clamped,
        perfNow: typeof performance !== "undefined" ? performance.now() : 0,
      };
      setRemainingMs(clamped);
      setBoundedBy(newBoundedBy);
      if (newIdleTimeoutMs) setIdleTimeoutMs(newIdleTimeoutMs);
    },
    []
  );

  // Sync SSR props on route navigation
  useEffect(() => {
    const nextRem = Math.max(0, new Date(fallbackExpiresIso).getTime() - Date.now());
    syncTiming(nextRem, initialBoundedBy, initialIdleTimeoutMs);
  }, [fallbackExpiresIso, initialBoundedBy, initialIdleTimeoutMs, syncTiming]);

  const fetchTopbarStatus = useCallback(
    async (force = false) => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden" && !force) return;
      const now = Date.now();
      if (!force && now - lastPollAtRef.current < 10_000) return;
      lastPollAtRef.current = now;

      try {
        const res = await fetch("/api/v1/pro-admin/topbar-status", { cache: "no-store" });
        if (res.status === 401) {
          router.replace("/pro-admin/login?reason=expired");
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as TopbarStatusPayload;
        if (data.session) {
          syncTiming(data.session.remainingMs, data.session.boundedBy, data.session.idleTimeoutMs);
        }
        if (data.notifications) {
          setUnreadCount(data.notifications.unreadCount);
        }
        if (caps.canViewAegis && data.aegis) {
          setAegis(data.aegis);
          if (
            lastAegisStatusRef.current &&
            lastAegisStatusRef.current !== data.aegis.status &&
            data.aegis.status !== "Secure"
          ) {
            setAnnouncement(`AEGIS security status changed to ${data.aegis.status}: ${data.aegis.reason}`);
          }
          lastAegisStatusRef.current = data.aegis.status;
        }
      } catch {
        // tolerate transient offline state
      }
    },
    [caps.canViewAegis, router, syncTiming]
  );

  // Initial fetch + smart polling + visibility refetch
  useEffect(() => {
    void fetchTopbarStatus(true);
    const intervalMs = caps.canViewAegis ? 30_000 : 60_000;
    const timer = window.setInterval(() => {
      void fetchTopbarStatus(false);
    }, intervalMs);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchTopbarStatus(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [caps.canViewAegis, fetchTopbarStatus]);

  // Cross-tab BroadcastChannel sync
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const bc = new BroadcastChannel(CHANNEL_NAME);
    bc.onmessage = (event: MessageEvent<BroadcastMessage>) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === "session_refreshed" && msg.payload) {
        syncTiming(msg.payload.remainingMs, msg.payload.boundedBy, msg.payload.idleTimeoutMs);
      } else if (msg.type === "notifications_updated") {
        if (typeof msg.unreadCount === "number") {
          setUnreadCount(msg.unreadCount);
        } else {
          void fetchTopbarStatus(true);
        }
      } else if (msg.type === "logout") {
        router.replace("/pro-admin/login");
        router.refresh();
      }
    };
    return () => bc.close();
  }, [fetchTopbarStatus, router, syncTiming]);

  // 1-second monotonic ticker + threshold announcements
  useEffect(() => {
    const tick = window.setInterval(() => {
      const elapsed =
        (typeof performance !== "undefined" ? performance.now() : 0) - anchorRef.current.perfNow;
      const next = Math.max(0, anchorRef.current.remainingMs - elapsed);
      setRemainingMs(next);

      if (next <= 0) {
        if (lastThresholdRef.current !== "expired") {
          lastThresholdRef.current = "expired";
          fetch("/api/v1/pro-admin/auth/logout", { method: "POST" }).catch(() => {});
          if (typeof BroadcastChannel !== "undefined") {
            const bc = new BroadcastChannel(CHANNEL_NAME);
            bc.postMessage({ type: "logout" } satisfies BroadcastMessage);
            bc.close();
          }
          router.replace("/pro-admin/login?reason=expired");
          router.refresh();
        }
        return;
      }

      if (next < 3 * 60_000) {
        if (lastThresholdRef.current !== "red") {
          lastThresholdRef.current = "red";
          setAnnouncement("Session expires in under 3 minutes. Click countdown to refresh.");
        }
      } else if (next < 10 * 60_000) {
        if (lastThresholdRef.current !== "amber") {
          lastThresholdRef.current = "amber";
          setAnnouncement("Session expires in under 10 minutes. Click countdown to refresh.");
        }
      } else {
        lastThresholdRef.current = "normal";
      }
    }, 1000);

    return () => window.clearInterval(tick);
  }, [router]);

  // Close profile menu on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const absoluteCapped = boundedBy === "absolute" && remainingMs <= idleTimeoutMs;
  const isRed = remainingMs > 0 && remainingMs < 3 * 60_000;
  const isAmber = remainingMs >= 3 * 60_000 && remainingMs < 10 * 60_000;

  const handleRefreshSession = async () => {
    if (refreshing || absoluteCapped) return;
    setRefreshing(true);
    try {
      const res = await fetch("/api/v1/pro-admin/auth/refresh", { method: "POST" });
      if (res.status === 401) {
        router.replace("/pro-admin/login?reason=expired");
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as { session: TopbarStatusPayload["session"] };
      if (data.session) {
        syncTiming(data.session.remainingMs, data.session.boundedBy, data.session.idleTimeoutMs);
        lastThresholdRef.current = "normal";
        setJustRefreshed(true);
        setAnnouncement("Session refreshed.");
        setTimeout(() => setJustRefreshed(false), 1800);
        if (typeof BroadcastChannel !== "undefined") {
          const bc = new BroadcastChannel(CHANNEL_NAME);
          bc.postMessage({ type: "session_refreshed", payload: data.session } satisfies BroadcastMessage);
          bc.close();
        }
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleSignOut = async () => {
    setMenuOpen(false);
    if (typeof BroadcastChannel !== "undefined") {
      const bc = new BroadcastChannel(CHANNEL_NAME);
      bc.postMessage({ type: "logout" } satisfies BroadcastMessage);
      bc.close();
    }
    await onLogout();
  };

  const countdownClasses = isRed
    ? "border-red-400 bg-red-50 text-red-800 qfl-blink-red"
    : isAmber
      ? "border-amber-400 bg-amber-50 text-amber-900 qfl-blink-amber"
      : justRefreshed
        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50";

  const aegisStatus = aegis?.status ?? "Secure";
  const aegisClasses =
    aegisStatus === "Under Attack"
      ? "border-red-400 bg-red-50 text-red-800 qfl-blink-red"
      : aegisStatus === "Elevated" || aegisStatus === "Degraded"
        ? "border-amber-400 bg-amber-50 text-amber-900 qfl-blink-amber"
        : "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/70";

  const bellBadge = unreadCount >= 100 ? "99+" : String(unreadCount);

  return (
    <div className="flex items-center gap-2 shrink-0 ml-auto">
      {/* Screen-reader threshold announcements only */}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>

      {/* 1. Web token / session expiry countdown */}
      <button
        type="button"
        onClick={handleRefreshSession}
        disabled={refreshing || absoluteCapped}
        aria-live="off"
        title={
          absoluteCapped
            ? "24-hour maximum session limit reached — please sign in again before expiry"
            : "Click to refresh session timer back to 59:59"
        }
        className={`inline-flex items-center gap-1.5 rounded-md border font-mono font-medium transition-colors ${
          compact ? "min-h-[36px] px-2 text-[11px]" : "h-9 px-2.5 text-xs"
        } ${countdownClasses} ${absoluteCapped ? "opacity-90 cursor-not-allowed" : ""}`}
      >
        {refreshing ? (
          <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
        ) : (
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="tabular-nums whitespace-nowrap">
          {formatCountdown(remainingMs, compact)}
        </span>
      </button>

      {/* 2. Notifications bell */}
      <Link
        href="/pro-admin/notifications"
        aria-label={`Notifications (${unreadCount > 0 ? `${bellBadge} unread` : "no unread"})`}
        title="Notifications Center"
        className={`relative inline-flex items-center justify-center rounded-md border transition-colors ${
          compact ? "h-9 w-9" : "h-9 w-9"
        } ${
          pathname.startsWith("/pro-admin/notifications")
            ? "border-orange-400 bg-orange-50 text-orange-700"
            : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
        }`}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-red-600 px-1 py-0.5 text-center font-mono text-[10px] font-bold leading-none text-white shadow-xs">
            {bellBadge}
          </span>
        )}
      </Link>

      {/* 3. AEGIS status pill (hidden if user lacks AEGIS permission) */}
      {caps.canViewAegis && (
        <Link
          href="/pro-admin/aegis"
          title={aegis ? `AEGIS: ${aegis.reason}` : "AEGIS Security Command Center"}
          aria-label={`AEGIS security status: ${aegisStatus}`}
          className={`inline-flex items-center gap-1.5 rounded-md border font-mono font-semibold transition-colors ${
            compact ? "h-9 px-2 text-[11px]" : "h-9 px-2.5 text-xs"
          } ${aegisClasses}`}
        >
          {aegisStatus === "Secure" ? (
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="whitespace-nowrap">
            {compact ? aegisStatus : `AEGIS · ${aegisStatus}`}
          </span>
        </Link>
      )}

      {/* 4. Profile dropdown */}
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          aria-label="Account profile menu"
          className={`inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white text-left transition-colors hover:border-slate-300 hover:bg-slate-50 ${
            compact ? "h-9 px-1.5" : "h-9 pl-1.5 pr-2.5"
          }`}
        >
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 font-mono text-[10px] font-bold text-white">
            {getInitials(session.name)}
          </span>
          {!compact && (
            <>
              <span className="hidden xl:flex flex-col leading-tight min-w-0">
                <span className="max-w-[120px] truncate text-xs font-semibold text-slate-900">
                  {session.name}
                </span>
                <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                  {session.role.replace("_", " ")}
                </span>
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            </>
          )}
        </button>

        {menuOpen && (
          <div
            role="menu"
            aria-label="User profile options"
            className="absolute right-0 z-50 mt-2 w-64 rounded-lg border border-slate-200 bg-white shadow-lg"
          >
            <div className="border-b border-slate-100 px-3.5 py-2.5">
              <p className="truncate text-sm font-semibold text-slate-900">{session.name}</p>
              <p className="truncate text-xs text-slate-500">{session.email}</p>
              <span className="mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-700">
                {session.role.replace("_", " ")}
              </span>
            </div>
            <div className="py-1">
              <Link
                href="/pro-admin/profile"
                role="menuitem"
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2.5 px-3.5 py-2 text-sm text-slate-700 hover:bg-slate-50 hover:text-slate-900"
              >
                <UserIcon className="h-4 w-4 text-slate-500" aria-hidden="true" />
                My Profile
              </Link>
              <button
                type="button"
                role="menuitem"
                onClick={handleSignOut}
                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium text-red-700 hover:bg-red-50"
              >
                <LogOut className="h-4 w-4 text-red-600" aria-hidden="true" />
                Sign out
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
