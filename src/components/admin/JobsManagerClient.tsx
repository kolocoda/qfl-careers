"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, Pause, Play, XCircle, Sparkles, Sliders } from "lucide-react";
import { formatWatDateTime } from "@/lib/env";

interface JobItem {
  posting: {
    id: string;
    slug: string;
    intakeType: string;
    state: string;
    opensAt: string | null;
    closesAt: string | null;
    requisitionId: string | null;
  };
  version: {
    id: string;
    versionNumber: number;
    publicContent: { title: string; department: string; productLine: string };
  };
  requisition: {
    id: string;
    reference: string;
    headcountTarget: number;
    headcountFilled: number;
    contentApprovedAt: string | null;
    fundingApprovedAt: string | null;
    payApprovedAt: string | null;
    activeRubricVersionId: string | null;
    scoreSortingEnabled: boolean;
  } | null;
  profileSourceId: string;
  questions: {
    id: string;
    position: number;
    prompt: string;
    type: string;
    required: boolean;
    helpText?: string | null;
    options?: string[] | null;
    maxLength?: number | null;
    minVal?: number | null;
    maxVal?: number | null;
    privateGradingGuidance?: string | null;
    criterionKey?: string | null;
  }[];
  rubrics: {
    id: string;
    versionNumber: number;
    status: string;
    criteria: { key: string; name: string; weight: number; evidenceGuide: string; anchors: Record<string, string> }[];
    mustHaves: { key: string; label: string; description: string }[];
  }[];
}

export function JobsManagerClient({
  initialItems,
  canPublish,
  canApproveRubric,
  canApproveGates = false,
  canCreateFromCatalogue = false,
}: {
  initialItems: JobItem[];
  canPublish: boolean;
  canApproveRubric: boolean;
  canApproveGates?: boolean;
  canCreateFromCatalogue?: boolean;
}) {
  const [items, setItems] = useState(initialItems);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [newQuestionByPosting, setNewQuestionByPosting] = useState<Record<string, string>>({});

  const refresh = async () => {
    const res = await fetch("/api/v1/admin/jobs").then((r) => r.json());
    if (res.items) setItems(res.items);
  };

  const callTransition = async (postingId: string, body: Record<string, unknown>) => {
    setBusy(postingId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${postingId}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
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

  const handleApproveRubric = async (item: JobItem) => {
    const latest = item.rubrics[0];
    setBusy(item.posting.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${item.posting.id}/rubrics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          latest
            ? {
                mode: "save",
                approve: true,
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

  const handleAddQuestion = async (item: JobItem) => {
    const prompt = (newQuestionByPosting[item.posting.id] || "").trim();
    if (prompt.length < 5) return;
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
      const res = await fetch(`/api/v1/admin/jobs/${item.posting.id}/questions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questions: nextQuestions }),
      });
      const json = await res.json();
      if (!res.ok) setFeedback(json?.error?.message || "Failed to update questions.");
      else {
        setNewQuestionByPosting({ ...newQuestionByPosting, [item.posting.id]: "" });
        setFeedback(`Published question set v${json.versionNumber}.`);
        await refresh();
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Jobs, Requisitions &amp; Rubrics</h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage 3-gate approvals (content, funding, pay), WAT scheduling, versioned questions and approved AI screening rubrics.
          </p>
        </div>
        {canCreateFromCatalogue && (
          <Link
            href="/admin/catalogue"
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
          const isInterest = posting.intakeType === "interest";
          const allGatesApproved =
            isInterest ||
            Boolean(
              requisition?.contentApprovedAt &&
                requisition?.fundingApprovedAt &&
                requisition?.payApprovedAt
            );
          const approvedRubric = item.rubrics.find((r) => r.status === "approved");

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
                        posting.state === "open"
                          ? "bg-emerald-100 text-emerald-900"
                          : posting.state === "paused"
                            ? "bg-amber-100 text-amber-900"
                            : posting.state === "draft"
                              ? "bg-slate-200 text-slate-800"
                              : "bg-red-100 text-red-900"
                      }`}
                    >
                      {posting.state}
                    </span>
                    {isInterest && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                        <Sparkles className="h-3 w-3" /> POS Interest
                      </span>
                    )}
                    <span className="text-slate-500">v{version.versionNumber}</span>
                  </div>

                  <h2 className="mt-1.5 text-lg font-bold text-slate-900">{version.publicContent.title}</h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {version.publicContent.department} · {version.publicContent.productLine}
                    {posting.closesAt ? ` · Closes ${formatWatDateTime(posting.closesAt)}` : ""}
                  </p>
                </div>

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/jobs/${posting.slug}`}
                    target="_blank"
                    className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Preview
                    <ExternalLink className="h-3.5 w-3.5" />
                  </Link>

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

                  {canPublish && (posting.state === "draft" || posting.state === "paused") && (
                    <button
                      type="button"
                      disabled={busy === posting.id || !allGatesApproved}
                      onClick={() =>
                        callTransition(posting.id, {
                          action: posting.state === "paused" ? "resume" : "publish",
                        })
                      }
                      className="min-h-[36px] inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {posting.state === "paused" ? "Resume" : "Publish now"}
                    </button>
                  )}

                  {canPublish && posting.state === "open" && (
                    <>
                      <button
                        type="button"
                        disabled={busy === posting.id}
                        onClick={() => callTransition(posting.id, { action: "pause" })}
                        className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        Pause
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
                    <div className="flex items-center justify-between">
                      <p className="font-bold text-slate-700 flex items-center gap-1">
                        <Sliders className="h-3.5 w-3.5" /> AI Rubric
                      </p>
                      {approvedRubric ? (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                          v{approvedRubric.versionNumber} Approved
                        </span>
                      ) : (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                          Draft only
                        </span>
                      )}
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
                  <p className="font-bold text-slate-700">
                    Screening Questions ({item.questions.length})
                  </p>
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
                        placeholder="Add screening question..."
                        value={newQuestionByPosting[posting.id] || ""}
                        onChange={(e) =>
                          setNewQuestionByPosting({ ...newQuestionByPosting, [posting.id]: e.target.value })
                        }
                        className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddQuestion(item)}
                        className="rounded bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700"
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
    </div>
  );
}
