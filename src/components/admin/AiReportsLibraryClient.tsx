"use client";

import { useState } from "react";
import Link from "next/link";
import { Sparkles, Plus } from "lucide-react";
import type { ReportSpec } from "@/db/schema";
import { ReportCardRenderer } from "./ReportCardRenderer";

interface SavedReportItem {
  id: string;
  userId: string;
  title: string;
  specJson: ReportSpec;
  ownerName: string;
  dataAsOf: string;
  updatedAt: string;
}

export function AiReportsLibraryClient({
  initialReports,
  operationalContent,
  currentUserId,
  isAdmin = false,
  canUseIntelligence = true,
}: {
  initialReports: SavedReportItem[];
  operationalContent: React.ReactNode;
  currentUserId: string;
  isAdmin?: boolean;
  canUseIntelligence?: boolean;
}) {
  const [tab, setTab] = useState<"operational" | "ai">("operational");
  const [reports, setReports] = useState<SavedReportItem[]>(initialReports);
  const showAiTab = canUseIntelligence || reports.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1>Hiring &amp; Operations Reports</h1>
          <p className="text-sm text-slate-600">
            Standard scoped operational reports and shared AI-generated reports available across the team to avoid duplication.
          </p>
        </div>
        {canUseIntelligence && (
          <Link
            href="/pro-admin/intelligence"
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded bg-orange-600 px-4 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Build AI Report in Intelligence
          </Link>
        )}
      </div>

      {showAiTab && (
        <div className="attention-tabs flex items-center gap-5" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "operational"}
            aria-pressed={tab === "operational"}
            onClick={() => setTab("operational")}
            className="font-medium"
          >
            Operational Reports
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "ai"}
            aria-pressed={tab === "ai"}
            onClick={() => setTab("ai")}
            className="inline-flex items-center gap-2 font-medium"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Shared AI Reports</span>
            <span className="rounded px-1.5 py-0.5 text-[11px] tabular-nums">{reports.length}</span>
          </button>
        </div>
      )}

      {!showAiTab || tab === "operational" ? (
        operationalContent
      ) : reports.length === 0 ? (
        <div className="rounded-md border border-slate-200 bg-white p-10 text-center space-y-3">
          <Sparkles className="mx-auto h-7 w-7 text-slate-300" />
          <p className="text-sm font-semibold text-slate-800">No shared AI reports saved yet</p>
          <p className="text-xs text-slate-500">
            Ask QFL Intelligence something like &ldquo;Build a report of applications per department with a bar chart&rdquo; to generate and share one with the team here.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {reports.map((rep) => {
            const canManage = isAdmin || rep.userId === currentUserId;
            return (
              <ReportCardRenderer
                key={rep.id}
                reportId={rep.id}
                spec={rep.specJson}
                ownerName={rep.ownerName}
                canManage={canManage}
                compact
                onUpdated={(nextSpec) => {
                  setReports((prev) =>
                    prev.map((r) => (r.id === rep.id ? { ...r, title: nextSpec.title, specJson: nextSpec } : r))
                  );
                }}
                onDeleted={
                  canManage
                    ? () => {
                        setReports((prev) => prev.filter((r) => r.id !== rep.id));
                      }
                    : undefined
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
