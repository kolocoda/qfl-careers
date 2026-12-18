"use client";

import { useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  ExternalLink,
  Pause,
  Play,
  XCircle,
  Sparkles,
  Sliders,
  Pencil,
  Calendar,
  RotateCcw,
} from "lucide-react";
import { staffFetch } from "@/lib/passkey-client";
import { formatWatDateTime } from "@/lib/env";
import {
  JobEditorDrawer,
  type EditableJobItem,
  type EditorTab,
} from "./JobEditorDrawer";

export function JobsManagerClient({
  initialItems,
  canEditRubric = true,
  canPublish,
  canApproveRubric,
  canApproveGates = false,
  canCreateFromCatalogue = false,
}: {
  initialItems: EditableJobItem[];
  canEditRubric?: boolean;
  canPublish: boolean;
  canApproveRubric: boolean;
  canApproveGates?: boolean;
  canCreateFromCatalogue?: boolean;
}) {
  const [items, setItems] = useState<EditableJobItem[]>(initialItems);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [newQuestionByPosting, setNewQuestionByPosting] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ postingId: string; tab: EditorTab } | null>(null);

  const refresh = async () => {
    const res = await fetch("/api/v1/pro-admin/jobs").then((r) => r.json());
    if (res.items) setItems(res.items);
  };

  const callTransition = async (postingId: string, body: Record<string, unknown>) => {
    setBusy(postingId);
    setFeedback(null);
    try {
      const res = await staffFetch(`/api/v1/pro-admin/jobs/${postingId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, expectedVersion: items.find(i => i.posting.id === postingId)?.posting.version }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback(json?.error?.message || "Action failed.");
      } else {
        setFeedback("Updated successfully.");
        await refresh();
      }
    } finally {
      setBusy(null);
    }
  };

  const handleApproveRubric = async (item: EditableJobItem) => {
    const latest = item.rubrics[0];
    setBusy(item.posting.id);
    setFeedback(null);
    try {
      const res = await staffFetch(`/api/v1/pro-admin/jobs/${item.posting.id}/rubrics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          latest
            ? {
                mode: "save",
                approve: true,
                expectedRubricId: latest.id,
                strongFitThreshold: latest.strongFitThreshold,
                potentialFitThreshold: latest.potentialFitThreshold,
                mustHaves: latest.mustHaves,
                criteria: latest.criteria,
                changeSummary: "Approved for AI-assisted screening",
              }
            : { mode: "draft_from_jd", approve: false }
        ),
      });
      const json = await res.json();
      if (!res.ok) setFeedback(json?.error?.message || "Could not approve rubric.");
      else {
        setFeedback("Rubric updated.");
        await refresh();
      }
    } finally {
      setBusy(null);
    }
  };

  const handleAddQuestion = async (item: EditableJobItem) => {
    const prompt = (newQuestionByPosting[item.posting.id] || "").trim();
    if (prompt.length < 5) {
      setFeedback("Enter at least 5 characters for a screening question.");
      return;
    }
    setBusy(item.posting.id);
    setFeedback(null);
    try {
      const nextQuestions = [
        ...item.questions.map((q) => ({
          type: q.type,
          prompt: q.prompt,
          required: q.required,
          helpText: q.helpText ?? undefined,
          options: q.options ?? undefined,
          maxLength: q.maxLength ?? undefined,
          minVal: q.minVal ?? undefined,
          maxVal: q.maxVal ?? undefined,
          privateGradingGuidance: q.privateGradingGuidance ?? undefined,
          criterionKey: q.criterionKey ?? undefined,
        })),
        { type: "long_text", prompt, required: true },
      ];
      const res = await staffFetch(`/api/v1/pro-admin/jobs/${item.posting.id}/questions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersionId: item.version.id,
          publishImmediately: false,
          keepApproved: true,
          questions: nextQuestions,
        }),
      });
      const json = await res.json();
      if (!res.ok) setFeedback(json?.error?.message || "Failed to update questions.");
      else {
        setNewQuestionByPosting({ ...newQuestionByPosting, [item.posting.id]: "" });
        setFeedback(item.posting.state === "draft" ? `Saved question set v${json.versionNumber}.` : "Questions saved privately. Preview the changes and select Apply revision.");
        await refresh();
      }
    } finally {
      setBusy(null);
    }
  };

  const activeEditItem = editing
    ? items.find((i) => i.posting.id === editing.postingId) || null
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Jobs, Requisitions &amp; Rubrics</h1>
          <p className="mt-1 text-sm text-slate-600">
            Edit job descriptions before or after approval, preview drafts before publishing, configure WAT deadlines, and manage AI screening rubrics &amp; questions.
          </p>
        </div>
        {canCreateFromCatalogue && (
          <Link
            href="/pro-admin/catalogue"
            className="min-h-[40px] inline-flex items-center rounded-lg bg-orange-600 px-4 text-xs font-semibold text-white hover:bg-orange-700"
          >
            + New from 64-Profile Catalogue
          </Link>
        )}
      </div>

      {feedback && (
        <div role="status" className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-950">
          {feedback}
        </div>
      )}

      <div className="space-y-5">
        {items.map((item) => {
          const { posting, version, requisition } = item;
          const pendingRevision = posting.currentVersionId !== version.id;
          const status = item.effectiveStatus === "unavailable" ? posting.state : item.effectiveStatus;
          const isInterest = posting.intakeType === "interest";
          const allGatesApproved =
            isInterest ||
            Boolean(
              requisition?.contentApprovedAt &&
                requisition?.fundingApprovedAt &&
                requisition?.payApprovedAt
            );
          const approvedRubric = item.rubrics.find((r) => r.status === "approved");
          const totalRespCount = (version.publicContent.responsibilities || []).reduce(
            (sum, r) => sum + r.items.length,
            0
          );

          return (
            <article key={posting.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-slate-600">{item.profileSourceId}</span>
                    {requisition && (
                      <span className="font-mono text-slate-500">{requisition.reference}</span>
                    )}
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-bold uppercase tracking-wider text-[11px] ${
                        status === "open"
                          ? "bg-emerald-100 text-emerald-900"
                          : status === "paused"
                            ? "bg-amber-100 text-amber-900"
                            : posting.state === "draft" || posting.state === "scheduled"
                              ? "bg-slate-200 text-slate-800"
                              : "bg-red-100 text-red-900"
                      }`}
                    >
                      {status}
                    </span>
                    {isInterest && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                        <Sparkles className="h-3 w-3" /> POS Interest
                      </span>
                    )}
                    <span className="text-slate-500">v{version.versionNumber}</span>
                    <span className="text-slate-400">· {totalRespCount} responsibilities</span>
                  </div>

                  <h2 className="mt-1.5 text-lg font-bold text-slate-900">{version.publicContent.title}</h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {version.publicContent.department} · {version.publicContent.productLine}
                    {posting.closesAt
                      ? ` · Deadline: ${formatWatDateTime(posting.closesAt)}`
                      : " · No expiration date set"}
                  </p>
                </div>

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {requisition && !isInterest && (
                    <Link
                      href={`/pro-admin/applications?requisitionId=${encodeURIComponent(requisition.id)}`}
                      className="min-h-[36px] inline-flex items-center rounded-lg bg-[#0b1117] px-3 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      View applicants
                    </Link>
                  )}

                  {canPublish && (
                    <button
                      type="button"
                      onClick={() => setEditing({ postingId: posting.id, tab: "description" })}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:border-orange-400 hover:text-orange-700"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit JD
                    </button>
                  )}

                  {canPublish && (
                    <button
                      type="button"
                      onClick={() => setEditing({ postingId: posting.id, tab: "schedule" })}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Calendar className="h-3.5 w-3.5" />
                      Deadline
                    </button>
                  )}

                  <Link
                    href={`/jobs/${posting.slug}?preview=1`}
                    target="_blank"
                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Preview
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>

                  {canPublish && pendingRevision && (
                    <button type="button" disabled={busy === posting.id}
                      className="rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white"
                      onClick={() => {
                        if (window.confirm("Apply this revision to the listing? Its visibility will stay the same.")) {
                          void callTransition(posting.id, { action: "apply_revision", revisionId: version.id });
                        }
                      }}>Apply revision v{version.versionNumber}</button>
                  )}
                  {canApproveGates && requisition && !allGatesApproved && (
                    <button
                      type="button"
                      disabled={busy === posting.id}
                      onClick={() =>
                        callTransition(posting.id, {
                          action: "approve_gates",
                          gates: ["content", "funding", "pay"],
                          budgetApprovalRef: `FIN-OK-${item.profileSourceId}`,
                        })
                      }
                      className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve Content, Funding &amp; Pay
                    </button>
                  )}

                  {canPublish && (posting.state === "draft" || status === "paused") && (
                    <button
                      type="button"
                      disabled={busy === posting.id || !allGatesApproved}
                      onClick={() =>
                        callTransition(posting.id, {
                          action: status === "paused" ? "resume" : "publish",
                        })
                      }
                      className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {status === "paused" ? "Resume" : "Publish now"}
                    </button>
                  )}

                  {canPublish && status === "open" && (
                    <>
                      <button
                        type="button"
                        disabled={busy === posting.id}
                        onClick={() => callTransition(posting.id, { action: "pause" })}
                        className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                        title="Keep the description visible and stop new applications"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        Pause applications
                      </button>
                      <button
                        type="button"
                        disabled={busy === posting.id}
                        onClick={() => callTransition(posting.id, { action: "close" })}
                        className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-800 hover:bg-red-100"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Close
                      </button>
                    </>
                  )}

                  {canPublish && ["open","paused","closed","scheduled"].includes(posting.state) && (
                    <button type="button" disabled={busy === posting.id}
                      className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-800"
                      onClick={() => {
                        if (window.confirm("Hide this listing, including its public link? Applicant records will be kept.")) {
                          void callTransition(posting.id, {action: "withdraw"});
                        }
                      }}>Unlist</button>
                  )}
                  {canPublish && (status === "closed" || posting.state === "withdrawn") && (
                    <button
                      type="button"
                      disabled={busy === posting.id}
                      onClick={() => callTransition(posting.id, { action: "reopen" })}
                      className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reopen
                    </button>
                  )}
                </div>
              </div>

              {/* Governance, Headcount & Rubric Summary */}
              <div className="grid gap-4 md:grid-cols-3 border-t border-slate-100 pt-4 text-xs">
                {requisition ? (
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="font-bold text-slate-700">Headcount &amp; Approvals</p>
                    <p className="mt-1 tabular-nums text-slate-900 font-semibold">
                      {requisition.headcountFilled} / {requisition.headcountTarget} positions filled
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <span className={requisition.contentApprovedAt ? "text-emerald-700 font-semibold" : "text-slate-400"}>
                        {requisition.contentApprovedAt ? "✓" : "○"} Content
                      </span>
                      <span className={requisition.fundingApprovedAt ? "text-emerald-700 font-semibold" : "text-slate-400"}>
                        {requisition.fundingApprovedAt ? "✓" : "○"} Funding
                      </span>
                      <span className={requisition.payApprovedAt ? "text-emerald-700 font-semibold" : "text-slate-400"}>
                        {requisition.payApprovedAt ? "✓" : "○"} Pay
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg bg-amber-50/70 p-3">
                    <p className="font-bold text-amber-950">Expression of Interest Campaign</p>
                    <p className="mt-1 text-amber-900">
                      Provisional POS role. Registrants remain in Interest until invited to a funded requisition.
                    </p>
                  </div>
                )}

                {/* Rubric Panel */}
                {requisition && (
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-slate-700 flex items-center gap-1">
                        <Sliders className="h-3.5 w-3.5" /> AI Rubric
                      </p>
                      <div className="flex items-center gap-1.5">
                        {approvedRubric ? (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                            v{approvedRubric.versionNumber} Approved
                          </span>
                        ) : (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                            Draft only
                          </span>
                        )}
                        {canEditRubric && (
                          <button
                            type="button"
                            onClick={() => setEditing({ postingId: posting.id, tab: "rubric" })}
                            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:border-orange-400 hover:text-orange-700"
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    </div>
                    {item.rubrics[0] && (
                      <ul className="mt-1.5 space-y-0.5 text-slate-600">
                        {item.rubrics[0].criteria.map((c) => (
                          <li key={c.key} className="flex justify-between">
                            <span className="truncate pr-2">{c.name}</span>
                            <span className="tabular-nums font-semibold text-slate-800">{c.weight}%</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {canApproveRubric && !approvedRubric && (
                      <button
                        type="button"
                        disabled={busy === posting.id}
                        onClick={() => handleApproveRubric(item)}
                        className="mt-2 rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                      >
                        Approve Rubric for AI Screening
                      </button>
                    )}
                  </div>
                )}

                {/* Questions Editor */}
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-slate-700">
                      Screening Questions ({item.questions.length})
                    </p>
                    {canPublish && (
                      <button
                        type="button"
                        onClick={() => setEditing({ postingId: posting.id, tab: "questions" })}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:border-orange-400 hover:text-orange-700"
                      >
                        Manage
                      </button>
                    )}
                  </div>
                  <ul className="mt-1 space-y-1 text-slate-600">
                    {item.questions.map((q) => (
                      <li key={q.id} className="truncate">
                        {q.position}. {q.prompt}
                      </li>
                    ))}
                  </ul>
                  {canPublish && (
                    <div className="mt-2 flex gap-1.5">
                      <input
                        type="text"
                        placeholder="Quick-add screening question..."
                        value={newQuestionByPosting[posting.id] || ""}
                        onChange={(e) =>
                          setNewQuestionByPosting({ ...newQuestionByPosting, [posting.id]: e.target.value })
                        }
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy === posting.id}
                        onClick={() => handleAddQuestion(item)}
                        className="rounded bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
                      >
                        Add
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {activeEditItem && editing && (
        <JobEditorDrawer
          item={activeEditItem}
          initialTab={editing.tab}
          canPublish={canPublish}
          canEditRubric={canEditRubric}
          canApproveRubric={canApproveRubric}
          onClose={() => setEditing(null)}
          onSaved={async (msg) => {
            setFeedback(msg);
            await refresh();
          }}
        />
      )}
    </div>
  );
}
