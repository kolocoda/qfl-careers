"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  Shield,
  ShieldAlert,
  ShieldCheck,
  Cpu,
  FileText,
  RefreshCw,
  Activity,
  Ban,
  AlertTriangle,
  Search,
  Package,
  Server,
  Users,
  KeyRound,
  Eye,
  CheckCircle2,
  ExternalLink,
  X,
  Lock,
  Unlock,
  Download,
  Plus,
  Trash2,
  Link2,
  Clock,
} from "lucide-react";

interface OverviewData {
  checkedAt: string;
  checkedAtWat: string;
  lastWeeklyReportSentAt: string | null;
  lastWeeklyReportSentWat: string | null;
  systemStatus: {
    status: "Secure" | "Elevated" | "Under Attack" | "Degraded";
    reason: string;
    headline: string;
  };
  summary: {
    activeThreats5m: number;
    threatsToday: number;
    vulnerabilitiesTotal: number;
    vulnerabilitiesCritical: number;
    vulnerabilitiesHigh: number;
    latestScanStatus: string;
    postureScore: number;
  };
  counts: {
    activeEvents: number;
    blockedIps: number;
    fraudDetections: number;
    staffUsers: number;
  };
  coverage: Array<{
    key: string;
    label: string;
    status: "active" | "error";
    count24h: number;
    lastTriggeredAt: string | null;
  }>;
  posture: {
    score: number;
    checks: Array<{
      id: string;
      control: string;
      status: "pass" | "warn" | "fail";
      severity: string;
      detail: string;
      remediation: string;
    }>;
  };
  chainIntegrity: {
    valid: boolean;
    checkedCount: number;
    brokenAtId: string | null;
    reason?: string;
  };
  services: Array<{
    serviceName: string;
    status: "healthy" | "degraded" | "down";
    latencyMs: number;
    details: string;
    checkedAt: string;
  }>;
}

interface RuntimeInfo {
  component: string;
  detectedVersion: string;
  supportStatus: "supported" | "maintenance" | "eol" | "unknown";
  eolDate: string;
  notes: string;
}

interface StepUpState {
  elevated: boolean;
  elevatedUntil: string | null;
  remainingSeconds: number;
  pendingChallengeExpiresAt: string | null;
}

interface SecurityEventRow {
  id: string;
  type: string;
  severity: "low" | "medium" | "high" | "critical";
  ip: string;
  userId: string | null;
  userName: string | null;
  userAgent: string | null;
  method: string | null;
  path: string | null;
  matchedRule: string | null;
  payloadExcerpt: string | null;
  status: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  notes: string | null;
  hash: string;
}

interface BlockedIpRow {
  id: string;
  ipOrCidr: string;
  reason: string;
  sourceEventId: string | null;
  createdBy: string;
  expiresAt: string | null;
  status: string;
  createdAt: string;
}

interface AllowlistRow {
  id: string;
  ipOrCidr: string;
  label: string;
  createdAt: string;
}

interface FraudRow {
  id: string;
  applicationId: string | null;
  applicationRef: string | null;
  candidateName: string | null;
  flagType: string;
  severity: string;
  reason: string;
  status: string;
  reviewerName: string | null;
  notes: string | null;
  createdAt: string;
}

interface ScanRow {
  id: string;
  triggerType: string;
  status: string;
  postureScore: number;
  summary: string;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  triggeredByName: string;
  startedAt: string;
}

interface ScanFindingRow {
  id: string;
  category: string;
  title: string;
  severity: string;
  status: string;
  remediation: string;
  evidence: string | null;
}

interface DependencyRow {
  id: string;
  packageName: string;
  currentVersion: string;
  vulnerabilityTitle: string;
  advisoryId: string | null;
  severity: string;
  fixedVersion: string | null;
}

interface StaffSummaryRow {
  id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  mfaRequired: boolean;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  activeSessionCount: number;
  latestIp: string | null;
  failedLogins24h: number;
  actions24h: number;
  isLocked: boolean;
}

interface StaffTrailDetail {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    isActive: boolean;
    mfaRequired: boolean;
    lastLoginAt: string | null;
  };
  activeSessions: Array<{
    id: string;
    ipAddress: string | null;
    userAgent: string | null;
    lastActiveAt: string;
    expiresAt: string;
    stepupElevated: boolean;
  }>;
  loginHistory: Array<{
    id: string;
    outcome: "success" | "failed";
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: string;
  }>;
  actions: Array<{
    id: string;
    action: string;
    entityType: string;
    entityId: string;
    ipAddress: string | null;
    metadata: Record<string, unknown>;
    createdAt: string;
  }>;
}

type AegisTab =
  | "events"
  | "blocks"
  | "fraud"
  | "scans"
  | "dependencies"
  | "runtimes"
  | "services"
  | "staff_activity";

function relativeTime(iso: string | null): string {
  if (!iso) return "Never";
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} hr${hrs === 1 ? "" : "s"} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function formatWat(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Lagos",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d) + " WAT"
  );
}

function humanEventType(t: string): string {
  return t.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function severityPill(sev: string) {
  switch (sev) {
    case "critical":
      return "bg-red-100 text-red-900 border-red-300";
    case "high":
      return "bg-orange-100 text-orange-900 border-orange-300";
    case "medium":
    case "moderate":
      return "bg-amber-100 text-amber-900 border-amber-300";
    default:
      return "bg-slate-100 text-slate-700 border-slate-300";
  }
}

function statusPillClasses(status: OverviewData["systemStatus"]["status"]) {
  switch (status) {
    case "Secure":
      return { pill: "bg-emerald-50 text-emerald-800 border-emerald-200", dot: "bg-emerald-500" };
    case "Elevated":
      return { pill: "bg-amber-50 text-amber-900 border-amber-300", dot: "bg-amber-500" };
    case "Under Attack":
      return { pill: "bg-red-50 text-red-900 border-red-300", dot: "bg-red-600 animate-pulse" };
    case "Degraded":
      return { pill: "bg-orange-50 text-orange-900 border-orange-300", dot: "bg-orange-600" };
  }
}

export function AegisDashboardClient({
  initialOverview,
  initialRuntimes,
  initialStepUp,
  canManage,
  canViewStaffActivity,
}: {
  initialOverview: OverviewData;
  initialRuntimes: RuntimeInfo[];
  initialStepUp: StepUpState;
  canManage: boolean;
  canViewStaffActivity: boolean;
}) {
  const [overview, setOverview] = useState<OverviewData>(initialOverview);
  const [runtimes, setRuntimes] = useState<RuntimeInfo[]>(initialRuntimes);
  const [stepup, setStepup] = useState<StepUpState>(initialStepUp);
  const [activeTab, setActiveTab] = useState<AegisTab>("events");
  const [banner, setBanner] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingLiveCount, setPendingLiveCount] = useState(0);

  // Posture drawer
  const [postureOpen, setPostureOpen] = useState(false);

  // Step-Up UI state
  const [otpInput, setOtpInput] = useState("");
  const [otpRequestedHint, setOtpRequestedHint] = useState<string | null>(null);
  const [stepupCountdown, setStepupCountdown] = useState(initialStepUp.remainingSeconds);

  // Threat Events tab state
  const [events, setEvents] = useState<SecurityEventRow[]>([]);
  const [eventsTotal, setEventsTotal] = useState(0);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [evStatus, setEvStatus] = useState("active");
  const [evType, setEvType] = useState("all");
  const [evSeverity, setEvSeverity] = useState("all");
  const [evIp, setEvIp] = useState("");
  const [evFrom, setEvFrom] = useState("");
  const [evTo, setEvTo] = useState("");
  const [evOffset, setEvOffset] = useState(0);
  const [selectedEventIds, setSelectedEventIds] = useState<string[]>([]);
  const [eventDrawer, setEventDrawer] = useState<{
    event: SecurityEventRow;
    relatedEvents: Array<{ id: string; type: string; severity: string; path: string | null; status: string; count: number; lastSeen: string }>;
  } | null>(null);
  const [eventNote, setEventNote] = useState("");

  // Blocked IPs & Allowlist tab state
  const [blocks, setBlocks] = useState<BlockedIpRow[]>([]);
  const [allowlist, setAllowlist] = useState<AllowlistRow[]>([]);
  const [newBlockIp, setNewBlockIp] = useState("");
  const [newBlockReason, setNewBlockReason] = useState("");
  const [newBlockMins, setNewBlockMins] = useState("60");
  const [newAllowIp, setNewAllowIp] = useState("");
  const [newAllowLabel, setNewAllowLabel] = useState("");

  // Fraud tab state
  const [fraudItems, setFraudItems] = useState<FraudRow[]>([]);

  // Scans & Dependencies tab state
  const [scans, setScans] = useState<ScanRow[]>([]);
  const [scanFindingsList, setScanFindingsList] = useState<ScanFindingRow[]>([]);
  const [dependencies, setDependencies] = useState<DependencyRow[]>([]);

  // Staff Activity tab state (Super Admin only)
  const [staffRows, setStaffRows] = useState<StaffSummaryRow[]>([]);
  const [staffDrawer, setStaffDrawer] = useState<StaffTrailDetail | null>(null);
  const [staffActionFilter, setStaffActionFilter] = useState("");

  // Countdown tick for elevated Step-Up window
  useEffect(() => {
    setStepupCountdown(stepup.remainingSeconds);
    if (!stepup.elevated || stepup.remainingSeconds <= 0) return;
    const t = setInterval(() => {
      setStepupCountdown((s) => {
        if (s <= 1) {
          setStepup((prev) => ({ ...prev, elevated: false, remainingSeconds: 0 }));
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [stepup.elevated, stepup.remainingSeconds]);

  // Real-time SSE connection with graceful fallback
  useEffect(() => {
    let es: EventSource | null = null;
    try {
      es = new EventSource("/api/v1/admin/aegis/stream");
      es.addEventListener("event", () => {
        setPendingLiveCount((c) => c + 1);
      });
      es.addEventListener("block", () => {
        setPendingLiveCount((c) => c + 1);
      });
    } catch {
      // SSE unavailable; manual/periodic refresh remains functional
    }
    return () => {
      es?.close();
    };
  }, []);

  const loadOverview = useCallback(async () => {
    const res = await fetch("/api/v1/admin/aegis/overview", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setOverview(json.overview);
      setRuntimes(json.runtimes);
      setStepup(json.stepup);
      setPendingLiveCount(0);
    }
  }, []);

  const loadEvents = useCallback(async () => {
    setEventsLoading(true);
    try {
      const sp = new URLSearchParams({
        status: evStatus,
        type: evType,
        severity: evSeverity,
        limit: "25",
        offset: String(evOffset),
      });
      if (evIp.trim()) sp.set("ip", evIp.trim());
      if (evFrom) sp.set("from", evFrom);
      if (evTo) sp.set("to", evTo);
      const res = await fetch(`/api/v1/admin/aegis/events?${sp.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setEvents(json.items || []);
        setEventsTotal(json.total || 0);
      }
    } finally {
      setEventsLoading(false);
    }
  }, [evStatus, evType, evSeverity, evIp, evFrom, evTo, evOffset]);

  const loadBlocks = useCallback(async () => {
    const res = await fetch("/api/v1/admin/aegis/blocks", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setBlocks(json.blockedIps || []);
      setAllowlist(json.allowlist || []);
    }
  }, []);

  const loadFraud = useCallback(async () => {
    const res = await fetch("/api/v1/admin/aegis/fraud", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setFraudItems(json.items || []);
    }
  }, []);

  const loadScans = useCallback(async () => {
    const res = await fetch("/api/v1/admin/aegis/scans", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setScans(json.scans || []);
      setScanFindingsList(json.latestFindings || []);
      setDependencies(json.dependencies || []);
    }
  }, []);

  const loadStaffActivity = useCallback(async () => {
    if (!canViewStaffActivity) return;
    const res = await fetch("/api/v1/admin/aegis/staff-activity", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setStaffRows(json.staff || []);
    }
  }, [canViewStaffActivity]);

  useEffect(() => {
    if (activeTab === "events") void loadEvents();
    if (activeTab === "blocks") void loadBlocks();
    if (activeTab === "fraud") void loadFraud();
    if (activeTab === "scans" || activeTab === "dependencies") void loadScans();
    if (activeTab === "staff_activity") void loadStaffActivity();
  }, [activeTab, loadEvents, loadBlocks, loadFraud, loadScans, loadStaffActivity]);

  const handleRefreshAll = async () => {
    setBusy(true);
    try {
      await Promise.all([
        loadOverview(),
        activeTab === "events" ? loadEvents() : Promise.resolve(),
        activeTab === "blocks" ? loadBlocks() : Promise.resolve(),
        activeTab === "fraud" ? loadFraud() : Promise.resolve(),
        activeTab === "scans" || activeTab === "dependencies" ? loadScans() : Promise.resolve(),
        activeTab === "staff_activity" ? loadStaffActivity() : Promise.resolve(),
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleRunScan = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/v1/admin/aegis/scans", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Security scan failed.");
      setBanner({ tone: "ok", text: `Scan complete: ${json.scan?.summary || "Updated."}` });
      await Promise.all([loadOverview(), loadScans()]);
    } catch (e) {
      setBanner({ tone: "err", text: e instanceof Error ? e.message : "Scan failed." });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestStepUp = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/v1/admin/auth/stepup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not send Step-Up OTP.");
      setOtpRequestedHint(json.deliveryHint || "your registered admin email");
      setBanner({
        tone: "ok",
        text: `Step-Up OTP dispatched to ${json.deliveryHint || "your admin email"} (valid 5 min).`,
      });
    } catch (e) {
      setBanner({ tone: "err", text: e instanceof Error ? e.message : "OTP request failed." });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(otpInput.trim())) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/v1/admin/auth/stepup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", code: otpInput.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Invalid Step-Up OTP.");
      setOtpInput("");
      setOtpRequestedHint(null);
      setStepup({
        elevated: true,
        elevatedUntil: json.elevatedUntil,
        remainingSeconds: json.remainingSeconds || 600,
        pendingChallengeExpiresAt: null,
      });
      setBanner({ tone: "ok", text: "Step-Up Authentication verified. Elevated session active for 10 minutes." });
    } catch (e) {
      setBanner({ tone: "err", text: e instanceof Error ? e.message : "Step-Up verification failed." });
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateEvents = async (ids: string[], status: string, notes?: string) => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/v1/admin/aegis/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventIds: ids, status, ...(notes !== undefined ? { notes } : {}) }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Update failed.");
      setSelectedEventIds([]);
      setBanner({ tone: "ok", text: `Updated ${json.updated} event(s) to ${status}.` });
      await Promise.all([loadEvents(), loadOverview()]);
      if (eventDrawer && ids.includes(eventDrawer.event.id)) {
        setEventDrawer(null);
      }
    } catch (e) {
      setBanner({ tone: "err", text: e instanceof Error ? e.message : "Action failed." });
    } finally {
      setBusy(false);
    }
  };

  const openEventDetail = async (id: string) => {
    const res = await fetch(`/api/v1/admin/aegis/events/${id}`, { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setEventDrawer(json);
      setEventNote(json.event?.notes || "");
    }
  };

  const handleBlockAction = async (payload: Record<string, unknown>, okMsg: string) => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/v1/admin/aegis/blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "IP policy update failed.");
      setBanner({ tone: "ok", text: okMsg });
      await Promise.all([loadBlocks(), loadOverview()]);
    } catch (e) {
      setBanner({ tone: "err", text: e instanceof Error ? e.message : "IP policy error." });
    } finally {
      setBusy(false);
    }
  };

  const handleReviewFraud = async (flagId: string, status: "confirmed_fraud" | "dismissed") => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/v1/admin/aegis/fraud", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ flagId, status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Could not update fraud flag.");
      setBanner({ tone: "ok", text: `Fraud detection marked as ${status.replace("_", " ")}.` });
      await Promise.all([loadFraud(), loadOverview()]);
    } catch (e) {
      setBanner({ tone: "err", text: e instanceof Error ? e.message : "Update failed." });
    } finally {
      setBusy(false);
    }
  };

  const openStaffTrail = async (userId: string, actionQuery = "") => {
    const sp = new URLSearchParams({ userId });
    if (actionQuery.trim()) sp.set("actionQuery", actionQuery.trim());
    const res = await fetch(`/api/v1/admin/aegis/staff-activity?${sp.toString()}`, { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setStaffDrawer(json);
    }
  };

  const handleRevokeStaffSession = async (sessionId: string, targetUserId: string) => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch("/api/v1/admin/aegis/staff-activity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revoke_session", sessionId, targetUserId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to revoke session.");
      setBanner({ tone: "ok", text: "Staff session revoked immediately." });
      await Promise.all([loadStaffActivity(), openStaffTrail(targetUserId, staffActionFilter)]);
    } catch (e) {
      setBanner({ tone: "err", text: e instanceof Error ? e.message : "Session revoke failed." });
    } finally {
      setBusy(false);
    }
  };

  const statusStyle = statusPillClasses(overview.systemStatus.status);

  return (
    <div className="space-y-5">
      {/* A. AEGIS HEADER CARD */}
      <section className="rounded-md border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-[#111416] text-white">
              <Cpu className="h-6 w-6 text-[#ff651f]" aria-hidden="true" />
              <span
                className={`absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-white ${statusStyle.dot}`}
                aria-hidden="true"
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="!mb-0 !text-2xl font-semibold tracking-tight text-slate-900">AEGIS</h1>
                <span className="text-xs text-slate-500">
                  · Adaptive Encryption Guardian Intelligence System
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 text-xs font-semibold ${statusStyle.pill}`}
                >
                  {overview.systemStatus.status === "Secure" ? (
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {overview.systemStatus.status}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    overview.chainIntegrity.valid
                      ? "border-slate-200 bg-slate-50 text-slate-700"
                      : "border-red-300 bg-red-50 text-red-900"
                  }`}
                  title={
                    overview.chainIntegrity.valid
                      ? `SHA-256 hash chain verified across ${overview.chainIntegrity.checkedCount} event(s)`
                      : overview.chainIntegrity.reason || "Chain integrity violation"
                  }
                >
                  <Link2 className="h-3 w-3" aria-hidden="true" />
                  {overview.chainIntegrity.valid
                    ? `Chain Verified (${overview.chainIntegrity.checkedCount})`
                    : "Chain Tamper Alert"}
                </span>
              </div>

              <p className="mt-1.5 text-sm font-medium text-slate-700">
                {overview.systemStatus.headline}
              </p>

              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 font-mono">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Last checked: {overview.checkedAtWat}
                </span>
                <span>
                  Last auto security report sent:{" "}
                  {overview.lastWeeklyReportSentWat
                    ? `${overview.lastWeeklyReportSentWat} (${relativeTime(overview.lastWeeklyReportSentAt)})`
                    : "Not yet sent"}
                </span>
                <Link href="/admin/pipeline" className="text-orange-700 hover:underline font-sans font-medium">
                  Business Audit Trail (Pipeline &amp; Audit) →
                </Link>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPostureOpen(true)}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Shield className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              Security Posture ({overview.summary.postureScore}%)
            </button>
            <a
              href="/api/v1/admin/aegis/reports?download=pdf"
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              Generate Report
            </a>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRefreshAll()}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRunScan()}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded bg-orange-600 px-3.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              Run Scan
            </button>
          </div>
        </div>
      </section>

      {pendingLiveCount > 0 && (
        <div
          role="status"
          className="flex items-center justify-between rounded border border-orange-300 bg-orange-50 px-4 py-2.5 text-xs font-medium text-orange-950"
        >
          <span>
            {pendingLiveCount} new live security event{pendingLiveCount === 1 ? "" : "s"} received in real time.
          </span>
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            className="rounded bg-orange-600 px-2.5 py-1 text-xs font-semibold text-white"
          >
            Load updates
          </button>
        </div>
      )}

      {banner && (
        <div
          role={banner.tone === "err" ? "alert" : "status"}
          className={`flex items-center justify-between rounded border px-4 py-3 text-xs font-medium ${
            banner.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss message">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* B. FOUR LIVE SUMMARY CARDS */}
      <div className="metrics grid sm:grid-cols-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setEvStatus("active");
            setActiveTab("events");
          }}
          className="bg-white p-5 text-left transition-all hover:bg-slate-50/70"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider font-mono">Active Threats</span>
            <ShieldAlert className="h-4 w-4 text-slate-500" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-semibold tabular-nums text-slate-900">
            {overview.summary.activeThreats5m}
          </p>
          <p className="mt-1 text-xs text-slate-500">Last 5 minutes · click to inspect</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setEvStatus("all");
            setActiveTab("events");
          }}
          className="bg-white p-5 text-left transition-all hover:bg-slate-50/70"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider font-mono">Threats Today</span>
            <Activity className="h-4 w-4 text-orange-600" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-semibold tabular-nums text-slate-900">
            {overview.summary.threatsToday}
          </p>
          <p className="mt-1 text-xs text-slate-500">All severities — click to view</p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("scans")}
          className="bg-white p-5 text-left transition-all hover:bg-slate-50/70"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider font-mono">Vulnerabilities</span>
            <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-semibold tabular-nums text-slate-900">
            {overview.summary.vulnerabilitiesTotal}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {overview.summary.vulnerabilitiesCritical} critical, {overview.summary.vulnerabilitiesHigh} high — click to view
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("services")}
          className="bg-white p-5 text-left transition-all hover:bg-slate-50/70"
        >
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider font-mono">System Status</span>
            <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          </div>
          <p className="mt-3 text-2xl font-semibold text-slate-900">{overview.systemStatus.status}</p>
          <p className="mt-1 text-xs text-slate-500 line-clamp-2">{overview.systemStatus.reason}</p>
        </button>
      </div>

      {/* C. MONITORING COVERAGE STRIP */}
      <section className="rounded-md border border-slate-200 bg-white p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-slate-700" aria-hidden="true" />
            <h2 className="!text-sm font-semibold text-slate-900">AEGIS Monitoring Coverage</h2>
            <span className="text-xs text-slate-500">(Active in real time on API requests)</span>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            Hover chips for 24h trigger counts
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {overview.coverage.map((det) => (
            <span
              key={det.key}
              title={`${det.label} — Status: ${det.status.toUpperCase()} | 24h hits: ${det.count24h} | Last triggered: ${det.lastTriggeredAt ? formatWat(det.lastTriggeredAt) : "None in 24h"}`}
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium ${
                det.status === "error"
                  ? "border-red-300 bg-red-50 text-red-900"
                  : det.count24h > 0
                    ? "border-orange-200 bg-orange-50/70 text-slate-900"
                    : "border-slate-200 bg-slate-50 text-slate-700"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  det.status === "error"
                    ? "bg-red-600"
                    : det.count24h > 0
                      ? "bg-[#ff651f]"
                      : "bg-emerald-500"
                }`}
                aria-hidden="true"
              />
              <span>{det.label}</span>
              {det.count24h > 0 && (
                <span className="rounded bg-white px-1 font-mono text-[10px] font-bold text-slate-800">
                  {det.count24h}
                </span>
              )}
            </span>
          ))}
        </div>
      </section>

      {/* D. STEP-UP AUTHENTICATION PANEL */}
      <section className="rounded-md border border-slate-200 bg-white p-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-amber-700" aria-hidden="true" />
              <h2 className="!text-sm font-semibold text-slate-900">
                Step-Up Authentication — required for elevated admin operations
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              {stepup.elevated
                ? `Elevated session active — expires in ${Math.floor(stepupCountdown / 60)}m ${stepupCountdown % 60}s. Unblocking IPs, exports, role edits, and session revocations unlocked.`
                : "OTP sent to your registered admin email, valid 5 min. Required to unblock IPs, edit allowlists, export events/data, or revoke sessions."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {stepup.elevated ? (
              <span className="inline-flex items-center gap-1.5 rounded border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-mono text-xs font-semibold text-emerald-900">
                <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                Elevated ({Math.floor(stepupCountdown / 60)}:{String(stepupCountdown % 60).padStart(2, "0")})
              </span>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRequestStepUp()}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded border border-amber-400 bg-amber-50 px-3 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Request Step-Up OTP
                </button>
                <form onSubmit={handleVerifyStepUp} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    aria-label="Enter 6-digit Step-Up OTP"
                    placeholder={otpRequestedHint ? "6-digit OTP" : "Enter OTP"}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="h-9 w-28 rounded border border-slate-300 px-2.5 font-mono text-xs tracking-widest"
                  />
                  <button
                    type="submit"
                    disabled={busy || otpInput.length !== 6}
                    className="h-9 rounded bg-[#111416] px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                  >
                    Verify
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      </section>

      {/* E. TABBED OPERATIONAL PANEL */}
      <section className="rounded-md border border-slate-200 bg-white overflow-hidden">
        <div
          className="attention-tabs flex items-center overflow-x-auto px-4 pt-2"
          role="tablist"
          aria-label="AEGIS security sections"
        >
          {[
            { key: "events" as const, label: "Threat Events", icon: ShieldAlert, count: overview.counts.activeEvents },
            { key: "blocks" as const, label: "Blocked IPs", icon: Ban, count: overview.counts.blockedIps },
            { key: "fraud" as const, label: "Fraud Detections", icon: AlertTriangle, count: overview.counts.fraudDetections },
            { key: "scans" as const, label: "Scan Reports", icon: Search, count: null },
            { key: "dependencies" as const, label: "Dependencies", icon: Package, count: null },
            { key: "runtimes" as const, label: "Runtime Versions", icon: Cpu, count: null },
            { key: "services" as const, label: "Service Status", icon: Server, count: null },
            ...(canViewStaffActivity
              ? [{ key: "staff_activity" as const, label: "Staff Activity", icon: Users, count: overview.counts.staffUsers }]
              : []),
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                aria-pressed={active}
                onClick={() => setActiveTab(tab.key)}
                className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap"
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
                {tab.count !== null && tab.count > 0 && (
                  <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1: THREAT EVENTS */}
        {activeTab === "events" && (
          <div className="p-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by event status"
                value={evStatus}
                onChange={(e) => {
                  setEvStatus(e.target.value);
                  setEvOffset(0);
                }}
                className="h-9 rounded border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="active">Active</option>
                <option value="blocked">Blocked</option>
                <option value="acknowledged">Acknowledged</option>
                <option value="resolved">Resolved</option>
                <option value="false_positive">False positive</option>
                <option value="all">All Statuses</option>
              </select>

              <select
                aria-label="Filter by event type"
                value={evType}
                onChange={(e) => {
                  setEvType(e.target.value);
                  setEvOffset(0);
                }}
                className="h-9 rounded border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="all">All Types</option>
                {[
                  "failed_login",
                  "brute_force",
                  "sql_injection",
                  "xss_payload",
                  "path_traversal",
                  "command_injection",
                  "ssrf_probe",
                  "ddos_flood",
                  "rate_limit_exceeded",
                  "malicious_upload",
                  "malware_detected",
                  "suspicious_pdf",
                  "csrf_failure",
                  "idor_attempt",
                  "privilege_escalation_attempt",
                  "data_exfiltration_suspected",
                  "honeypot_triggered",
                  "scanner_detected",
                  "bot_activity",
                ].map((t) => (
                  <option key={t} value={t}>
                    {humanEventType(t)}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by severity"
                value={evSeverity}
                onChange={(e) => {
                  setEvSeverity(e.target.value);
                  setEvOffset(0);
                }}
                className="h-9 rounded border border-slate-300 bg-white px-2.5 text-xs"
              >
                <option value="all">All Severities</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>

              <input
                type="text"
                aria-label="Filter by IP address"
                placeholder="Filter IP…"
                value={evIp}
                onChange={(e) => {
                  setEvIp(e.target.value);
                  setEvOffset(0);
                }}
                className="h-9 w-36 rounded border border-slate-300 px-2.5 font-mono text-xs"
              />
              <input
                type="date"
                aria-label="From date"
                value={evFrom}
                onChange={(e) => setEvFrom(e.target.value)}
                className="h-9 rounded border border-slate-300 px-2 text-xs"
              />
              <input
                type="date"
                aria-label="To date"
                value={evTo}
                onChange={(e) => setEvTo(e.target.value)}
                className="h-9 rounded border border-slate-300 px-2 text-xs"
              />

              <a
                href={`/api/v1/admin/aegis/events?format=csv&status=${encodeURIComponent(evStatus)}`}
                className="ml-auto inline-flex h-9 items-center gap-1.5 rounded border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                title="Requires active Step-Up OTP session"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export CSV (Step-Up)
              </a>
            </div>

            {canManage && selectedEventIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded border border-orange-200 bg-orange-50 px-3 py-2 text-xs">
                <span className="font-semibold text-slate-900">
                  {selectedEventIds.length} selected
                </span>
                <button
                  type="button"
                  onClick={() => void handleUpdateEvents(selectedEventIds, "acknowledged")}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800"
                >
                  Acknowledge
                </button>
                <button
                  type="button"
                  onClick={() => void handleUpdateEvents(selectedEventIds, "resolved")}
                  className="rounded bg-emerald-700 px-2.5 py-1 font-semibold text-white"
                >
                  Mark Resolved
                </button>
                <button
                  type="button"
                  onClick={() => void handleUpdateEvents(selectedEventIds, "false_positive")}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700"
                >
                  False Positive
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-200 text-slate-500">
                  <tr>
                    {canManage && <th className="px-3 py-2.5 w-8">Sel</th>}
                    <th className="px-3 py-2.5">Type</th>
                    <th className="px-3 py-2.5">Severity</th>
                    <th className="px-3 py-2.5">IP Address</th>
                    <th className="px-3 py-2.5">Path</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Detected</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {eventsLoading ? (
                    <tr>
                      <td colSpan={canManage ? 8 : 7} className="px-4 py-8 text-center text-slate-500">
                        Loading threat telemetry…
                      </td>
                    </tr>
                  ) : events.length === 0 ? (
                    <tr>
                      <td colSpan={canManage ? 8 : 7} className="px-4 py-10 text-center text-slate-500">
                        No threat events match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    events.map((ev) => (
                      <tr key={ev.id} className="hover:bg-slate-50/70">
                        {canManage && (
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              aria-label={`Select event ${ev.id}`}
                              checked={selectedEventIds.includes(ev.id)}
                              onChange={(e) =>
                                setSelectedEventIds((prev) =>
                                  e.target.checked ? [...prev, ev.id] : prev.filter((x) => x !== ev.id)
                                )
                              }
                            />
                          </td>
                        )}
                        <td className="px-3 py-2.5">
                          <span className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-semibold text-slate-800">
                            {humanEventType(ev.type)}
                            {ev.count > 1 && (
                              <span className="rounded bg-slate-200 px-1 font-mono text-[10px]">
                                ×{ev.count}
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${severityPill(ev.severity)}`}
                          >
                            {ev.severity}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-800 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span>{ev.ip}</span>
                            <a
                              href={`https://ipinfo.io/${encodeURIComponent(ev.ip)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="External IP lookup"
                              className="text-slate-400 hover:text-orange-600"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            {canManage && (
                              <button
                                type="button"
                                title="Quick block this IP (60 min)"
                                onClick={() =>
                                  void handleBlockAction(
                                    {
                                      action: "block",
                                      ipOrCidr: ev.ip,
                                      reason: `Manual block from event ${ev.id} (${ev.type})`,
                                      durationMinutes: 60,
                                      sourceEventId: ev.id,
                                    },
                                    `Blocked ${ev.ip} for 60 minutes.`
                                  )
                                }
                                className="text-slate-400 hover:text-red-700"
                              >
                                <Ban className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-700 max-w-[220px] truncate">
                          {ev.method && <span className="font-bold text-slate-900 mr-1">{ev.method}</span>}
                          {ev.path || "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700">
                            {ev.status.replace("_", " ")}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap" title={formatWat(ev.lastSeen)}>
                          {relativeTime(ev.lastSeen)}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void openEventDetail(ev.id)}
                              className="rounded border border-slate-200 p-1.5 text-slate-600 hover:border-orange-400 hover:text-orange-700"
                              title="View event details"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {canManage && ev.status !== "resolved" && (
                              <button
                                type="button"
                                onClick={() => void handleUpdateEvents([ev.id], "resolved")}
                                className="rounded border border-slate-200 p-1.5 text-emerald-700 hover:bg-emerald-50"
                                title="Mark resolved"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {eventsTotal > 25 && (
              <div className="flex items-center justify-between text-xs text-slate-600 pt-2">
                <span>
                  Showing {evOffset + 1}–{Math.min(evOffset + 25, eventsTotal)} of {eventsTotal}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={evOffset === 0}
                    onClick={() => setEvOffset((o) => Math.max(0, o - 25))}
                    className="rounded border border-slate-300 px-3 py-1 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={evOffset + 25 >= eventsTotal}
                    onClick={() => setEvOffset((o) => o + 25)}
                    className="rounded border border-slate-300 px-3 py-1 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: BLOCKED IPS & ALLOWLIST */}
        {activeTab === "blocks" && (
          <div className="p-4 space-y-6">
            {canManage && (
              <div className="grid gap-4 lg:grid-cols-2">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleBlockAction(
                      {
                        action: "block",
                        ipOrCidr: newBlockIp,
                        reason: newBlockReason,
                        durationMinutes: newBlockMins === "permanent" ? null : Number(newBlockMins),
                      },
                      `Blocked ${newBlockIp}.`
                    );
                    setNewBlockIp("");
                    setNewBlockReason("");
                  }}
                  className="rounded border border-slate-200 bg-slate-50 p-3.5 space-y-2.5"
                >
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-700">Manual IP / CIDR Block</p>
                  <div className="grid sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="e.g. 203.0.113.50"
                      value={newBlockIp}
                      onChange={(e) => setNewBlockIp(e.target.value)}
                      className="h-9 rounded border border-slate-300 bg-white px-2.5 font-mono text-xs"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Reason"
                      value={newBlockReason}
                      onChange={(e) => setNewBlockReason(e.target.value)}
                      className="h-9 rounded border border-slate-300 bg-white px-2.5 text-xs"
                    />
                    <select
                      value={newBlockMins}
                      onChange={(e) => setNewBlockMins(e.target.value)}
                      className="h-9 rounded border border-slate-300 bg-white px-2 text-xs"
                    >
                      <option value="30">30 minutes</option>
                      <option value="60">1 hour</option>
                      <option value="1440">24 hours</option>
                      <option value="10080">7 days</option>
                      <option value="permanent">Permanent (manual)</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-8 inline-flex items-center gap-1 rounded bg-[#111416] px-3 text-xs font-semibold text-white"
                  >
                    <Ban className="h-3.5 w-3.5" /> Block IP
                  </button>
                </form>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleBlockAction(
                      { action: "allowlist_add", ipOrCidr: newAllowIp, label: newAllowLabel },
                      `Added ${newAllowIp} to never-block allowlist.`
                    );
                    setNewAllowIp("");
                    setNewAllowLabel("");
                  }}
                  className="rounded border border-slate-200 bg-slate-50 p-3.5 space-y-2.5"
                >
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Never-Block IP Allowlist (Step-Up Required)
                  </p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Office IP or CIDR"
                      value={newAllowIp}
                      onChange={(e) => setNewAllowIp(e.target.value)}
                      className="h-9 rounded border border-slate-300 bg-white px-2.5 font-mono text-xs"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Label (e.g. Enugu HQ Office)"
                      value={newAllowLabel}
                      onChange={(e) => setNewAllowLabel(e.target.value)}
                      className="h-9 rounded border border-slate-300 bg-white px-2.5 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-8 inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Allowlist Entry
                  </button>
                </form>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">IP / CIDR</th>
                    <th className="px-3 py-2.5">Reason</th>
                    <th className="px-3 py-2.5">Source</th>
                    <th className="px-3 py-2.5">Expires</th>
                    <th className="px-3 py-2.5">Status</th>
                    {canManage && <th className="px-3 py-2.5 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {blocks.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No blocked IPs recorded.
                      </td>
                    </tr>
                  ) : (
                    blocks.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">{b.ipOrCidr}</td>
                        <td className="px-3 py-2.5 text-slate-700">{b.reason}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-500">{b.createdBy}</td>
                        <td className="px-3 py-2.5 text-slate-600">{b.expiresAt ? formatWat(b.expiresAt) : "Permanent"}</td>
                        <td className="px-3 py-2.5">
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] uppercase">
                            {b.status}
                          </span>
                        </td>
                        {canManage && (
                          <td className="px-3 py-2.5 text-right">
                            {b.status === "active" && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleBlockAction(
                                    { action: "unblock", blockId: b.id },
                                    `Unblocked ${b.ipOrCidr}.`
                                  )
                                }
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:border-orange-400"
                              >
                                Unblock (Step-Up)
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Protected Never-Block Allowlist ({allowlist.length})
              </h3>
              <div className="flex flex-wrap gap-2">
                {allowlist.map((a) => (
                  <div
                    key={a.id}
                    className="inline-flex items-center gap-2 rounded border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs"
                  >
                    <span className="font-mono font-semibold text-emerald-950">{a.ipOrCidr}</span>
                    <span className="text-emerald-800">({a.label})</span>
                    {canManage && a.ipOrCidr !== "127.0.0.1" && a.ipOrCidr !== "::1" && (
                      <button
                        type="button"
                        aria-label={`Remove ${a.ipOrCidr}`}
                        onClick={() =>
                          void handleBlockAction(
                            { action: "allowlist_remove", allowlistId: a.id },
                            `Removed ${a.ipOrCidr} from allowlist.`
                          )
                        }
                        className="text-emerald-700 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: FRAUD DETECTIONS */}
        {activeTab === "fraud" && (
          <div className="p-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-slate-200 text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Flag Type</th>
                  <th className="px-3 py-2.5">Severity</th>
                  <th className="px-3 py-2.5">Applicant / Ref</th>
                  <th className="px-3 py-2.5">Reason</th>
                  <th className="px-3 py-2.5">Status</th>
                  {canManage && <th className="px-3 py-2.5 text-right">Review</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fraudItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      No fraudulent or suspicious application patterns flagged.
                    </td>
                  </tr>
                ) : (
                  fraudItems.map((f) => (
                    <tr key={f.id}>
                      <td className="px-3 py-2.5 font-semibold text-slate-900">{humanEventType(f.flagType)}</td>
                      <td className="px-3 py-2.5">
                        <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${severityPill(f.severity)}`}>
                          {f.severity}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        {f.applicationId ? (
                          <Link href={`/admin/applications/${f.applicationId}`} className="font-semibold text-orange-700 hover:underline">
                            {f.candidateName || f.applicationRef || f.applicationId}
                          </Link>
                        ) : (
                          <span className="text-slate-400">Unlinked</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">{f.reason}</td>
                      <td className="px-3 py-2.5 font-mono uppercase">{f.status.replace("_", " ")}</td>
                      {canManage && (
                        <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1.5">
                          {f.status === "open" && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleReviewFraud(f.id, "confirmed_fraud")}
                                className="rounded bg-red-700 px-2 py-1 font-semibold text-white"
                              >
                                Confirm Fraud
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleReviewFraud(f.id, "dismissed")}
                                className="rounded border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-700"
                              >
                                Dismiss
                              </button>
                            </>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 4: SCAN REPORTS */}
        {activeTab === "scans" && (
          <div className="p-4 space-y-5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">Scan Time (WAT)</th>
                    <th className="px-3 py-2.5">Trigger</th>
                    <th className="px-3 py-2.5">Posture</th>
                    <th className="px-3 py-2.5">Findings (C/H/M/L)</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scans.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No scans executed yet. Click &ldquo;Run Scan&rdquo; above to run a live posture &amp; dependency audit.
                      </td>
                    </tr>
                  ) : (
                    scans.map((s) => (
                      <tr key={s.id}>
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">{formatWat(s.startedAt)}</td>
                        <td className="px-3 py-2.5 capitalize">{s.triggerType} ({s.triggeredByName})</td>
                        <td className="px-3 py-2.5 font-mono font-bold">{s.postureScore}/100</td>
                        <td className="px-3 py-2.5 font-mono">
                          {s.criticalCount}/{s.highCount}/{s.mediumCount}/{s.lowCount}
                        </td>
                        <td className="px-3 py-2.5 font-mono uppercase">{s.status}</td>
                        <td className="px-3 py-2.5 text-slate-700">{s.summary}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {scanFindingsList.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Latest Scan Findings &amp; Remediation
                </h3>
                <div className="grid gap-2 md:grid-cols-2">
                  {scanFindingsList.map((f) => (
                    <div key={f.id} className="rounded border border-slate-200 p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{f.title}</span>
                        <span className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${severityPill(f.severity)}`}>
                          {f.status}
                        </span>
                      </div>
                      {f.evidence && <p className="text-slate-600">{f.evidence}</p>}
                      <p className="text-slate-500">Remediation: {f.remediation}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 5: DEPENDENCIES */}
        {activeTab === "dependencies" && (
          <div className="p-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-slate-200 text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Package</th>
                  <th className="px-3 py-2.5">Current Version</th>
                  <th className="px-3 py-2.5">Vulnerability / Advisory</th>
                  <th className="px-3 py-2.5">Severity</th>
                  <th className="px-3 py-2.5">Fixed Version</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dependencies.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-emerald-800 font-medium">
                      Zero high or critical lockfile vulnerabilities detected in the latest scan.
                    </td>
                  </tr>
                ) : (
                  dependencies.map((d) => (
                    <tr key={d.id}>
                      <td className="px-3 py-2.5 font-mono font-semibold">{d.packageName}</td>
                      <td className="px-3 py-2.5 font-mono">{d.currentVersion}</td>
                      <td className="px-3 py-2.5">
                        {d.vulnerabilityTitle} {d.advisoryId ? `(${d.advisoryId})` : ""}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${severityPill(d.severity)}`}>
                          {d.severity}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-emerald-800">{d.fixedVersion || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 6: RUNTIME VERSIONS */}
        {activeTab === "runtimes" && (
          <div className="p-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-slate-200 text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Component</th>
                  <th className="px-3 py-2.5">Detected Version</th>
                  <th className="px-3 py-2.5">Support Status</th>
                  <th className="px-3 py-2.5">EOL Window</th>
                  <th className="px-3 py-2.5">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runtimes.map((r) => (
                  <tr key={r.component}>
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{r.component}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-800">{r.detectedVersion}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          r.supportStatus === "supported"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : r.supportStatus === "eol"
                              ? "border-red-300 bg-red-50 text-red-900"
                              : "border-amber-200 bg-amber-50 text-amber-900"
                        }`}
                      >
                        {r.supportStatus}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600">{r.eolDate}</td>
                    <td className="px-3 py-2.5 text-slate-600">{r.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* TAB 7: SERVICE STATUS */}
        {activeTab === "services" && (
          <div className="p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {overview.services.map((s) => (
              <div key={s.serviceName} className="rounded border border-slate-200 p-4 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold uppercase text-slate-900">
                    {s.serviceName.replace("_", " ")}
                  </span>
                  <span
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                      s.status === "healthy"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : s.status === "down"
                          ? "border-red-300 bg-red-50 text-red-900"
                          : "border-amber-300 bg-amber-50 text-amber-900"
                    }`}
                  >
                    {s.status}
                  </span>
                </div>
                <p className="text-slate-600">{s.details}</p>
                <p className="font-mono text-[11px] text-slate-400">
                  Latency: {s.latencyMs}ms · Checked {relativeTime(s.checkedAt)}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* TAB 8: STAFF ACTIVITY AUDIT TRAIL (SUPER ADMIN ONLY) */}
        {activeTab === "staff_activity" && canViewStaffActivity && (
          <div className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-600">
                Super-Admin visibility into every staff account&apos;s logins, last seen timestamps, active sessions, and audited actions.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-200 text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">Staff User</th>
                    <th className="px-3 py-2.5">Role</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Last Login</th>
                    <th className="px-3 py-2.5">Last Seen</th>
                    <th className="px-3 py-2.5">Sessions</th>
                    <th className="px-3 py-2.5">24h Actions / Fails</th>
                    <th className="px-3 py-2.5 text-right">Audit Trail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {staffRows.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-slate-900">{u.name}</p>
                        <p className="font-mono text-[11px] text-slate-500">{u.email}</p>
                      </td>
                      <td className="px-3 py-2.5 font-mono uppercase">{u.role.replace("_", " ")}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                            u.isLocked
                              ? "bg-red-100 text-red-900"
                              : u.isActive
                                ? "bg-emerald-50 text-emerald-800"
                                : "bg-slate-200 text-slate-700"
                          }`}
                        >
                          {u.isLocked ? "Locked" : u.isActive ? "Active" : "Disabled"}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap" title={formatWat(u.lastLoginAt)}>
                        {u.lastLoginAt ? formatWat(u.lastLoginAt) : "Never"}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap" title={formatWat(u.lastSeenAt)}>
                        {relativeTime(u.lastSeenAt)}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums">
                        {u.activeSessionCount}
                        {u.latestIp && <span className="block text-[10px] text-slate-400">{u.latestIp}</span>}
                      </td>
                      <td className="px-3 py-2.5 font-mono tabular-nums">
                        {u.actions24h} /{" "}
                        <span className={u.failedLogins24h > 0 ? "text-red-700 font-bold" : "text-slate-500"}>
                          {u.failedLogins24h} fail
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setStaffActionFilter("");
                            void openStaffTrail(u.id);
                          }}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:border-orange-400 hover:text-orange-700"
                        >
                          Inspect Trail →
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* SECURITY POSTURE DRAWER */}
      {postureOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40" role="dialog" aria-label="Security Posture">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Security Posture · {overview.posture.score}/100
                </h2>
                <p className="text-xs text-slate-500">Live platform control evaluation &amp; remediation checklist</p>
              </div>
              <button type="button" onClick={() => setPostureOpen(false)} aria-label="Close posture drawer">
                <X className="h-5 w-5 text-slate-500" />
              </button>
            </div>
            <div className="space-y-3">
              {overview.posture.checks.map((c) => (
                <div key={c.id} className="rounded border border-slate-200 p-3.5 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{c.control}</span>
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                        c.status === "pass"
                          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                          : c.status === "warn"
                            ? "border-amber-200 bg-amber-50 text-amber-900"
                            : "border-red-300 bg-red-50 text-red-900"
                      }`}
                    >
                      {c.status}
                    </span>
                  </div>
                  <p className="text-slate-700">{c.detail}</p>
                  {c.status !== "pass" && (
                    <p className="text-slate-500">
                      <strong>Remediation:</strong> {c.remediation}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* XSS-SAFE EVENT DETAIL DRAWER */}
      {eventDrawer && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40" role="dialog" aria-label="Security Event Details">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {humanEventType(eventDrawer.event.type)}
                </h2>
                <p className="font-mono text-xs text-slate-500">{eventDrawer.event.id}</p>
              </div>
              <button type="button" onClick={() => setEventDrawer(null)} aria-label="Close event drawer">
                <X className="h-5 w-5 text-slate-500" />
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-slate-500 uppercase font-mono">IP Address</dt>
                <dd className="font-mono font-semibold text-slate-900">{eventDrawer.event.ip}</dd>
              </div>
              <div>
                <dt className="text-slate-500 uppercase font-mono">Severity / Status</dt>
                <dd className="font-mono uppercase font-semibold text-slate-900">
                  {eventDrawer.event.severity} · {eventDrawer.event.status}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 uppercase font-mono">Method &amp; Path</dt>
                <dd className="font-mono text-slate-800 break-all">
                  {eventDrawer.event.method || "—"} {eventDrawer.event.path || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 uppercase font-mono">Matched Rule</dt>
                <dd className="font-mono text-slate-800">{eventDrawer.event.matchedRule || "—"}</dd>
              </div>
              <div>
                <dt className="text-slate-500 uppercase font-mono">First / Last Seen</dt>
                <dd className="text-slate-700">
                  {formatWat(eventDrawer.event.firstSeen)} → {formatWat(eventDrawer.event.lastSeen)} (×{eventDrawer.event.count})
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 uppercase font-mono">SHA-256 Chain Hash</dt>
                <dd className="font-mono text-[10px] text-slate-600 break-all">{eventDrawer.event.hash}</dd>
              </div>
            </dl>

            {/* STRICTLY ESCAPED, NON-EXECUTABLE PAYLOAD DISPLAY (XSS-SAFE!) */}
            <div className="space-y-1.5">
              <p className="font-mono text-[11px] font-bold uppercase text-slate-600">
                Sanitised Payload Excerpt (Escaped Plaintext — Non-Executable)
              </p>
              <pre className="rounded border border-slate-200 bg-slate-950 p-3 font-mono text-xs text-slate-100 whitespace-pre-wrap break-all select-all">
                <code>{eventDrawer.event.payloadExcerpt || "(No payload excerpt recorded)"}</code>
              </pre>
            </div>

            {canManage && (
              <div className="space-y-2 border-t border-slate-200 pt-4">
                <label className="block text-xs font-semibold text-slate-700">Analyst Triage Note</label>
                <textarea
                  rows={2}
                  value={eventNote}
                  onChange={(e) => setEventNote(e.target.value)}
                  className="w-full rounded border border-slate-300 p-2 text-xs"
                  placeholder="Record investigation outcome…"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleUpdateEvents([eventDrawer.event.id], "acknowledged", eventNote)}
                    className="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800"
                  >
                    Acknowledge
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUpdateEvents([eventDrawer.event.id], "resolved", eventNote)}
                    className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Resolve
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUpdateEvents([eventDrawer.event.id], "false_positive", eventNote)}
                    className="rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
                  >
                    False Positive
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleBlockAction(
                        {
                          action: "block",
                          ipOrCidr: eventDrawer.event.ip,
                          reason: `Blocked from event ${eventDrawer.event.id}`,
                          durationMinutes: 120,
                          sourceEventId: eventDrawer.event.id,
                        },
                        `Blocked ${eventDrawer.event.ip} for 120 minutes.`
                      )
                    }
                    className="rounded bg-red-700 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Block IP (2h)
                  </button>
                </div>
              </div>
            )}

            {eventDrawer.relatedEvents.length > 0 && (
              <div className="space-y-2 border-t border-slate-200 pt-4">
                <p className="font-mono text-[11px] font-bold uppercase text-slate-600">
                  Related Events from {eventDrawer.event.ip}
                </p>
                <ul className="space-y-1.5 text-xs">
                  {eventDrawer.relatedEvents.map((re) => (
                    <li key={re.id} className="flex items-center justify-between rounded border border-slate-200 px-2.5 py-1.5">
                      <span>
                        <strong>{humanEventType(re.type)}</strong> · <span className="font-mono">{re.path || "—"}</span>
                      </span>
                      <span className="text-slate-500">{relativeTime(re.lastSeen)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUPER-ADMIN STAFF ACTIVITY AUDIT TRAIL DRAWER */}
      {staffDrawer && canViewStaffActivity && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40" role="dialog" aria-label="Staff Activity Audit Trail">
          <div className="w-full max-w-2xl bg-white h-full overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{staffDrawer.user.name}</h2>
                <p className="font-mono text-xs text-slate-500">
                  {staffDrawer.user.email} · {staffDrawer.user.role.toUpperCase()}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/v1/admin/aegis/staff-activity?userId=${encodeURIComponent(staffDrawer.user.id)}&format=csv`}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" /> CSV (Step-Up)
                </a>
                <button type="button" onClick={() => setStaffDrawer(null)} aria-label="Close staff activity drawer">
                  <X className="h-5 w-5 text-slate-500" />
                </button>
              </div>
            </div>

            {/* Active Sessions */}
            <div className="space-y-2">
              <h3 className="font-mono text-[11px] font-bold uppercase text-slate-600">
                Active Sessions ({staffDrawer.activeSessions.length})
              </h3>
              {staffDrawer.activeSessions.length === 0 ? (
                <p className="text-xs text-slate-500">No active sessions.</p>
              ) : (
                <div className="space-y-2">
                  {staffDrawer.activeSessions.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 p-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-slate-900">
                          {s.ipAddress || "Unknown IP"} · Last seen {relativeTime(s.lastActiveAt)}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">{s.userAgent || "Unknown client"}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRevokeStaffSession(s.id, staffDrawer.user.id)}
                        className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-900 hover:bg-red-100"
                      >
                        Revoke (Step-Up)
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Login History */}
            <div className="space-y-2">
              <h3 className="font-mono text-[11px] font-bold uppercase text-slate-600">
                Login History ({staffDrawer.loginHistory.length})
              </h3>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {staffDrawer.loginHistory.length === 0 ? (
                  <p className="text-xs text-slate-500">No login events recorded yet.</p>
                ) : (
                  staffDrawer.loginHistory.map((l) => (
                    <div key={l.id} className="flex items-center justify-between rounded border border-slate-200 px-3 py-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                            l.outcome === "success" ? "bg-emerald-50 text-emerald-800" : "bg-red-100 text-red-900"
                          }`}
                        >
                          {l.outcome}
                        </span>
                        <span className="font-mono text-slate-700">{l.ipAddress || "—"}</span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">{formatWat(l.createdAt)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Chronological Action Audit Trail */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-mono text-[11px] font-bold uppercase text-slate-600">
                  Chronological Action Trail ({staffDrawer.actions.length})
                </h3>
                <div className="flex gap-1.5">
                  <input
                    type="search"
                    value={staffActionFilter}
                    onChange={(e) => setStaffActionFilter(e.target.value)}
                    placeholder="Filter action or entity…"
                    className="h-8 rounded border border-slate-300 px-2 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void openStaffTrail(staffDrawer.user.id, staffActionFilter)}
                    className="h-8 rounded bg-[#111416] px-2.5 text-xs font-semibold text-white"
                  >
                    Filter
                  </button>
                </div>
              </div>
              <div className="space-y-1.5">
                {staffDrawer.actions.length === 0 ? (
                  <p className="text-xs text-slate-500">No audited actions match this filter.</p>
                ) : (
                  staffDrawer.actions.map((a) => (
                    <div key={a.id} className="rounded border border-slate-200 px-3 py-2 text-xs space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">{a.action}</span>
                        <span className="font-mono text-[11px] text-slate-500">{formatWat(a.createdAt)}</span>
                      </div>
                      <p className="font-mono text-[11px] text-slate-600">
                        {a.entityType}:{a.entityId} {a.ipAddress ? `· IP ${a.ipAddress}` : ""}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
