"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  BookOpen,
  Briefcase,
  Inbox,
  Sparkles,
  BrainCircuit,
  Mail,
  BarChart3,
  Activity,
  Shield,
  Settings,
  ExternalLink,
  ChevronRight,
  Menu,
  X,
} from "lucide-react";
import { useState } from "react";
import type { StaffSession } from "@/lib/auth";
import { getAdminCapabilities, type AdminCapabilities } from "@/lib/admin-capabilities";
import { ThemeControl } from "../ThemeControl";
import { GlobalSearchBar } from "./GlobalSearchBar";
import { TopBarControls } from "./TopBarControls";

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  exact?: boolean;
  group: "core" | "ops";
  canView: (caps: AdminCapabilities) => boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/pro-admin", label: "Overview", icon: LayoutDashboard, exact: true, group: "core", canView: (c) => c.canViewOverview },
  { href: "/pro-admin/catalogue", label: "Catalogue", icon: BookOpen, group: "core", canView: (c) => c.canViewCatalogue },
  { href: "/pro-admin/jobs", label: "Jobs & Rubrics", icon: Briefcase, group: "core", canView: (c) => c.canViewJobs },
  { href: "/pro-admin/applications", label: "Applications", icon: Inbox, group: "core", canView: (c) => c.canViewApplications },
  { href: "/pro-admin/interest", label: "POS Interest", icon: Sparkles, group: "core", canView: (c) => c.canViewPosInterest },
  { href: "/pro-admin/intelligence", label: "Intelligence", icon: BrainCircuit, group: "ops", canView: (c) => c.canUseIntelligence },
  { href: "/pro-admin/communications", label: "Communications", icon: Mail, group: "ops", canView: (c) => c.canViewCommunications },
  { href: "/pro-admin/reports", label: "Reports", icon: BarChart3, group: "ops", canView: (c) => c.canViewReports },
  { href: "/pro-admin/pipeline", label: "Pipeline & Audit", icon: Activity, group: "ops", canView: (c) => c.canViewPipeline },
  { href: "/pro-admin/aegis", label: "AEGIS Security", icon: Shield, group: "ops", canView: (c) => c.canViewAegis },
  { href: "/pro-admin/settings", label: "Settings & Privacy", icon: Settings, group: "ops", canView: (c) => c.canViewSettings },
];

export function AdminShell({
  session,
  children,
}: {
  session: StaffSession;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const [logoutError, setLogoutError] = useState(false);
  const caps = getAdminCapabilities(session);
  const visibleNavItems = NAV_ITEMS.filter((item) => item.canView(caps));
  const firstOpsHref = visibleNavItems.find((item) => item.group === "ops")?.href;
  const handleLogout = async () => {
    setLogoutError(false);
    try {
      const response = await fetch("/api/v1/pro-admin/auth/logout", { method: "POST" });
      if (!response.ok) {
        setLogoutError(true);
        return;
      }
      router.replace("/pro-admin/login");
      router.refresh();
    } catch {
      setLogoutError(true);
    }
  };

  const navContent = (
    <div className="staff-rail flex h-full flex-col text-slate-200">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-6">
        <Link href="/pro-admin" className="flex items-center gap-2.5">
          <img src="/brand/lockup-white.png" width="174" alt="Quantum Forge Labs" />
        </Link>
        <button
          type="button"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-slate-400 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Staff navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {visibleNavItems.map((item) => {
          const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
          const Icon = item.icon;
          const isGroupStart = item.href === firstOpsHref;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              onClick={() => setMobileOpen(false)}
              className={`min-h-[40px] flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                isGroupStart ? "nav-group-start" : ""
              } ${
                active
                  ? "bg-white/10 text-white"
                  : "text-slate-300 hover:bg-white/5 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-3 space-y-2">
        <Link
          href="/"
          target="_blank"
          className="flex min-h-[38px] items-center justify-between rounded-lg bg-white/5 px-3 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white"
        >
          <span>View public portal</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
        <Link
          href="/pro-admin/profile"
          onClick={() => setMobileOpen(false)}
          className="block rounded-lg bg-white/5 px-3 py-2.5 transition-colors hover:bg-white/10"
        >
          <p className="truncate text-xs font-semibold text-white">{session.name}</p>
          <p className="truncate text-[11px] text-slate-400">{session.email}</p>
          <span className="mt-1.5 inline-block rounded bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-200">
            {session.role.replace("_", " ")} · Profile
          </span>
        </Link>
        {logoutError && (
          <p className="px-2 text-xs text-orange-200" role="alert">
            Sign-out failed. Your session may still be active. Please try again.
          </p>
        )}
      </div>
    </div>
  );

  const currentNavLabel =
    NAV_ITEMS.find((item) => (item.exact ? pathname === item.href : pathname.startsWith(item.href)))
      ?.label ||
    (pathname.startsWith("/pro-admin/search")
      ? "Search"
      : pathname.startsWith("/pro-admin/notifications")
        ? "Notifications"
        : pathname.startsWith("/pro-admin/profile")
          ? "My Profile"
          : undefined);

  return (
    <div data-staff-theme className="workspace min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 border-r border-slate-200 sticky top-0 h-screen">
        {navContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64 max-w-[80vw] h-full shadow-xl">{navContent}</div>
          <div
            className="flex-1 bg-black/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden sticky top-0 z-30 border-b border-slate-200 bg-white px-3 py-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <TopBarControls compact session={session} caps={caps} onLogout={handleLogout} />
            <ThemeControl />
          </div>
          <GlobalSearchBar compact canViewCv={caps.canViewCv} />
        </header>

        <div className="workspace-path hidden lg:flex sticky top-0 z-30">
          <div className="workspace-breadcrumb flex items-center gap-2 min-w-0">
            <Link href="/pro-admin" className="shrink-0">
              Recruitment
            </Link>
            <ChevronRight size={14} className="shrink-0" />
            <span className="truncate max-w-[160px]">{currentNavLabel}</span>
            {pathname.startsWith("/pro-admin/applications/") && (
              <>
                <ChevronRight size={14} className="shrink-0" />
                <span className="truncate">Candidate review</span>
              </>
            )}
            {pathname.startsWith("/pro-admin/reports/") && (
              <>
                <ChevronRight size={14} className="shrink-0" />
                <span className="truncate">Saved report</span>
              </>
            )}
          </div>
          <GlobalSearchBar canViewCv={caps.canViewCv} />
          <div className="ml-auto flex items-center gap-2 shrink-0">
            <TopBarControls session={session} caps={caps} onLogout={handleLogout} />
            <ThemeControl />
          </div>
        </div>
        <main id="main-content" className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1400px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
