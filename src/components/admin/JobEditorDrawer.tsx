"use client";

import { useState } from "react";
import Link from "next/link";
import {
  X,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  ExternalLink,
  Save,
  CheckCircle2,
  Calendar,
  Sliders,
  HelpCircle,
  FileText,
  Pause,
  Play,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { staffFetch } from "@/lib/passkey-client";
import type { PostingPublicContent } from "@/db/schema";

export interface EditableJobItem {
  effectiveStatus?: string;
  posting: {
    id: string;
    slug: string;
    intakeType: string;
    state: string;
    version?: number;
    opensAt: string | Date | null;
    closesAt: string | Date | null;
    requisitionId: string | null;
    currentVersionId?: string | null;
  };
  version: {
    id: string;
    versionNumber: number;
    publicContent: PostingPublicContent;
  };
  requisition: {
    id: string;
    reference: string;
    headcountTarget: number;
    headcountFilled: number;
    contentApprovedAt: string | Date | null;
    fundingApprovedAt: string | Date | null;
    payApprovedAt: string | Date | null;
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
    strongFitThreshold?: number;
    potentialFitThreshold?: number;
    criteria: {
      key: string;
      name: string;
      weight: number;
      evidenceGuide: string;
      anchors: Record<string, string>;
      keywords?: string[];
    }[];
    mustHaves: {
      key: string;
      label: string;
      description: string;
      minYears?: number;
      keywords?: string[];
    }[];
  }[];
}

export type EditorTab = "description" | "schedule" | "rubric" | "questions";

function utcIsoToWatInput(iso: string | Date | null): string {
  if (!iso) return "";
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // Africa/Lagos (WAT) is fixed UTC+01:00
  const wat = new Date(d.getTime() + 60 * 60 * 1000);
  return wat.toISOString().slice(0, 16);
}

function addDaysWatInput(days: number): string {
  const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000 + 60 * 60 * 1000);
  // Default closing time 23:59 WAT
  return `${target.toISOString().slice(0, 10)}T23:59`;
}

function slugKey(label: string, fallback: string): string {
  const s = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return s || fallback;
}

export function JobEditorDrawer({
  item,
  initialTab = "description",
  canPublish,
  canEditRubric,
  canApproveRubric,
  onClose,
  onSaved,
}: {
  item: EditableJobItem;
  initialTab?: EditorTab;
  canPublish: boolean;
  canEditRubric: boolean;
  canApproveRubric: boolean;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}) {
  const c0 = item.version.publicContent;
  const [tab, setTab] = useState<EditorTab>(initialTab);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // ---- Tab 1: Job Description State ----
  const [title, setTitle] = useState(c0.title);
  const [department, setDepartment] = useState(c0.department);
  const [productLine, setProductLine] = useState(c0.productLine);
  const [location, setLocation] = useState(c0.location);
  const [reportsTo, setReportsTo] = useState(c0.reportsTo);
  const [workArrangement, setWorkArrangement] = useState<"on_site" | "hybrid" | "remote">(
    c0.workArrangement || "on_site"
  );
  const [workPattern, setWorkPattern] = useState(c0.workPattern);
  const [engagement, setEngagement] = useState(c0.engagement);
  const [aboutQfl, setAboutQfl] = useState(
    c0.aboutQfl ||
      "Quantum Forge Labs is building an electronics manufacturing operation in Enugu, Nigeria. Its portfolio covers LED lighting and telecom equipment, with point-of-sale devices in development. The plant is designed to connect product engineering, surface-mount technology (SMT) and assembly with local service and support."
  );
  const [overview, setOverview] = useState(c0.overview);
  const [responsibilities, setResponsibilities] = useState<{ section: string; items: string[] }[]>(
    c0.responsibilities.length > 0
      ? c0.responsibilities.map((r) => ({ section: r.section, items: [...r.items] }))
      : [{ section: "Core responsibilities", items: [""] }]
  );
  const [decisionAuthority, setDecisionAuthority] = useState(c0.decisionAuthority || "");
  const [requiredQuals, setRequiredQuals] = useState<string[]>(
    c0.requiredQualifications.length > 0 ? [...c0.requiredQualifications] : [""]
  );
  const [preferredExp, setPreferredExp] = useState<string[]>([...c0.preferredExperience]);
  const [performanceMeasures, setPerformanceMeasures] = useState<
    { metric: string; description: string }[]
  >(c0.performanceMeasures.map((m) => ({ ...m })));
  const [whyJoinQfl, setWhyJoinQfl] = useState(c0.whyJoinQfl || "");
  const [approvedTimeline, setApprovedTimeline] = useState(
    c0.approvedTimeline ||
      "Shortlisted candidates are typically contacted within 10 working days of the closing date."
  );
  const [compSummary, setCompSummary] = useState(c0.compensationDisplay?.summaryText || "");
  const [relocationPolicy, setRelocationPolicy] = useState(
    c0.compensationDisplay?.relocationPolicy || ""
  );

  // ---- Tab 2: Schedule & Deadline State ----
  const [opensAtWat, setOpensAtWat] = useState(utcIsoToWatInput(item.posting.opensAt));
  const [closesAtWat, setClosesAtWat] = useState(utcIsoToWatInput(item.posting.closesAt));
  const [headcountTarget, setHeadcountTarget] = useState(
    item.requisition?.headcountTarget ?? 1
  );

  // ---- Tab 3: AI Rubric State ----
  const latestRubric = item.rubrics[0];
  const [strongFitThreshold, setStrongFitThreshold] = useState(
    latestRubric?.strongFitThreshold ?? 80
  );
  const [potentialFitThreshold, setPotentialFitThreshold] = useState(
    latestRubric?.potentialFitThreshold ?? 60
  );
  const [mustHaves, setMustHaves] = useState(
    (latestRubric?.mustHaves || []).map((m) => ({
      key: m.key,
      label: m.label,
      description: m.description,
      minYears: m.minYears ?? 0,
      keywordsText: (m.keywords || []).join(", "),
    }))
  );
  const [criteria, setCriteria] = useState(
    (latestRubric?.criteria || []).map((c) => ({
      key: c.key,
      name: c.name,
      weight: c.weight,
      evidenceGuide: c.evidenceGuide,
      anchors: {
        "0": c.anchors?.["0"] || "No relevant evidence provided",
        "1": c.anchors?.["1"] || "Minimal or indirect exposure",
        "2": c.anchors?.["2"] || "Solid hands-on experience in similar scope",
        "3": c.anchors?.["3"] || "Strong independent delivery with measurable results",
        "4": c.anchors?.["4"] || "Exceptional benchmark leadership and verified outcomes",
      },
      keywordsText: (c.keywords || []).join(", "),
    }))
  );
  const [rubricChangeSummary, setRubricChangeSummary] = useState("");
  const totalWeight = criteria.reduce((sum, c) => sum + (Number(c.weight) || 0), 0);

  // ---- Tab 4: Screening Questions State ----
  const [questionList, setQuestionList] = useState(
    item.questions.map((q) => ({
      type: (q.type || "long_text") as
        | "short_text"
        | "long_text"
        | "numeric"
        | "single_choice"
        | "multi_choice",
      prompt: q.prompt,
      helpText: q.helpText || "",
      optionsText: (q.options || []).join("\n"),
      required: q.required,
      maxLength: q.maxLength ?? 2500,
      minVal: q.minVal ?? undefined, maxVal: q.maxVal ?? undefined,
      privateGradingGuidance: q.privateGradingGuidance || "",
      criterionKey: q.criterionKey || "",
    }))
  );

  const buildQuestionsPayload = () =>
    questionList
      .filter((q) => q.prompt.trim().length >= 5)
      .map((q) => ({
        type: q.type,
        prompt: q.prompt.trim(),
        helpText: q.helpText.trim() || undefined,
        options:
          q.type === "single_choice" || q.type === "multi_choice"
            ? q.optionsText
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined,
        required: q.required,
        maxLength: q.maxLength || 2500,
        minVal: q.minVal, maxVal: q.maxVal,
        privateGradingGuidance: q.privateGradingGuidance.trim() || undefined,
        criterionKey: q.criterionKey.trim() || undefined,
      }));

  const handleSaveDescriptionAndQuestions = async () => {
    setError(null);
    setNotice(null);
    const cleanedResp = responsibilities
      .map((r) => ({
        section: r.section.trim(),
        items: r.items.map((x) => x.trim()).filter(Boolean),
      }))
      .filter((r) => r.section && r.items.length > 0);
    const cleanedReq = requiredQuals.map((s) => s.trim()).filter(Boolean);
    const cleanedPref = preferredExp.map((s) => s.trim()).filter(Boolean);
    const cleanedMeasures = performanceMeasures
      .map((m) => ({ metric: m.metric.trim(), description: m.description.trim() }))
      .filter((m) => m.metric && m.description);
    if (questionList.length > 15 || questionList.some(q => q.prompt.trim().length < 5)) {
      setError("Use up to 15 questions. Enter at least five characters for each prompt or remove the blank question.");
      return;
    }
    const qPayload = buildQuestionsPayload();

    if (!title.trim() || !overview.trim()) {
      setError("Title and role overview are required.");
      return;
    }
    if (cleanedResp.length === 0) {
      setError("Add at least one responsibility section with at least one bullet item.");
      return;
    }
    if (cleanedReq.length === 0) {
      setError("Add at least one required qualification.");
      return;
    }
    if (qPayload.length === 0) {
      setError("At least one screening question (5+ characters) is required.");
      return;
    }

    setSaving(true);
    try {
      const res = await staffFetch(`/api/v1/pro-admin/jobs/${item.posting.id}/questions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersionId: item.version.id,
          publishImmediately: false,
          keepApproved: true,
          description: {
            title: title.trim(),
            department: department.trim(),
            productLine: productLine.trim(),
            location: location.trim(),
            workPattern: workPattern.trim(),
            workArrangement,
            engagement: engagement.trim(),
            reportsTo: reportsTo.trim(),
            aboutQfl: aboutQfl.trim(),
            overview: overview.trim(),
            responsibilities: cleanedResp,
            decisionAuthority: decisionAuthority.trim() || undefined,
            requiredQualifications: cleanedReq,
            preferredExperience: cleanedPref,
            performanceMeasures: cleanedMeasures,
            whyJoinQfl: whyJoinQfl.trim() || undefined,
            approvedTimeline: approvedTimeline.trim() || undefined,
            ...(compSummary.trim()
              ? {
                  compensationDisplay: {
                    summaryText: compSummary.trim(),
                    relocationPolicy: relocationPolicy.trim() || undefined,
                  },
                }
              : {}),
          },
          questions: qPayload,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message || "Could not save job description.");
        return;
      }
      setNotice(item.posting.state === "draft" ? "Saved. Check Preview Mode." : "Saved privately. Preview the revision, then select Apply revision in Jobs.");
      await onSaved(`Saved listing revision v${json.versionNumber}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSchedule = async (action: "window" | "publish" | "schedule" | "pause" | "resume" | "close" | "reopen") => {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const res = await staffFetch(`/api/v1/pro-admin/jobs/${item.posting.id}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          expectedVersion: item.posting.version,
          opensAtWat: opensAtWat.trim() ? opensAtWat.trim() : null,
          closesAtWat: action === "reopen" && closesAtWat && closesAtWat <= utcIsoToWatInput(new Date()) ? null : closesAtWat.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message || "Could not update schedule or status.");
        return;
      }
      const msg =
        action === "window"
          ? "Application window & deadline updated."
          : action === "pause"
            ? "Applications paused. The description stays visible."
            : `Listing updated (${action}).`;
      setNotice(msg);
      await onSaved(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustHeadcount = async () => {
    if (!item.requisition) return;
    setError(null);
    setSaving(true);
    try {
      const res = await staffFetch(`/api/v1/pro-admin/jobs/${item.posting.id}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "adjust_headcount",
          headcountTarget: Number(headcountTarget),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message || "Could not update headcount.");
        return;
      }
      setNotice(`Headcount updated to ${headcountTarget}.`);
      await onSaved(`Headcount updated to ${headcountTarget}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRubric = async (approve: boolean) => {
    setError(null);
    setNotice(null);
    if (totalWeight !== 100) {
      setError(`Criterion weights must total 100% (currently ${totalWeight}%).`);
      return;
    }
    if (criteria.length === 0) {
      setError("Add at least one scoring criterion.");
      return;
    }
    setSaving(true);
    try {
      const usedKeys = new Set<string>();
      const preparedCriteria = criteria.map((c, idx) => {
        let key = slugKey(c.key || c.name, `criterion_${idx + 1}`);
        while (usedKeys.has(key)) key = `${key}_${idx + 1}`;
        usedKeys.add(key);
        return {
          key,
          name: c.name.trim() || `Criterion ${idx + 1}`,
          weight: Math.max(1, Math.round(Number(c.weight) || 0)),
          evidenceGuide: c.evidenceGuide.trim() || "Look for concrete, verifiable outcomes.",
          anchors: c.anchors,
          keywords: c.keywordsText
            .split(",")
            .map((k) => k.trim())
            .filter(Boolean),
        };
      });

      const usedMh = new Set<string>();
      const preparedMustHaves = mustHaves
        .filter((m) => m.label.trim())
        .map((m, idx) => {
          let key = slugKey(m.key || m.label, `must_have_${idx + 1}`);
          while (usedMh.has(key)) key = `${key}_${idx + 1}`;
          usedMh.add(key);
          return {
            key,
            label: m.label.trim(),
            description: m.description.trim() || m.label.trim(),
            ...(m.minYears > 0 ? { minYears: Number(m.minYears) } : {}),
            keywords: m.keywordsText
              .split(",")
              .map((k) => k.trim())
              .filter(Boolean),
          };
        });

      const res = await staffFetch(`/api/v1/pro-admin/jobs/${item.posting.id}/rubrics`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "save",
          expectedRubricId: latestRubric?.id,
          approve,
          strongFitThreshold: Number(strongFitThreshold),
          potentialFitThreshold: Number(potentialFitThreshold),
          mustHaves: preparedMustHaves,
          criteria: preparedCriteria,
          changeSummary:
            rubricChangeSummary.trim() ||
            (approve ? "Updated and approved AI screening rubric" : "Saved AI rubric draft"),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message || "Could not save AI rubric.");
        return;
      }
      const msg = approve
        ? `Rubric v${json.rubric?.versionNumber || ""} saved & approved for AI screening.`
        : `Rubric draft v${json.rubric?.versionNumber || ""} saved.`;
      setNotice(msg);
      await onSaved(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleAutoBalanceWeights = () => {
    if (criteria.length === 0) return;
    const base = Math.floor(100 / criteria.length);
    const remainder = 100 - base * criteria.length;
    setCriteria(
      criteria.map((c, i) => ({
        ...c,
        weight: base + (i < remainder ? 1 : 0),
      }))
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${item.version.publicContent.title}`}
    >
      <div className="flex h-full w-full max-w-4xl flex-col bg-white shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-[#0b1117] px-6 py-4 text-white">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono uppercase tracking-wider text-slate-300">
              <span>{item.profileSourceId}</span>
              {item.requisition && <span>· {item.requisition.reference}</span>}
              <span className="rounded bg-white/15 px-2 py-0.5 text-white">
                {item.posting.state}
              </span>
              <span>v{item.version.versionNumber}</span>
            </div>
            <h2 className="mt-1 truncate text-lg font-bold">{title || item.version.publicContent.title}</h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              href={`/jobs/${item.posting.slug}?preview=1`}
              target="_blank"
              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/20"
            >
              Preview Mode
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close editor"
              className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="flex overflow-x-auto border-b border-slate-200 bg-slate-50 px-6">
          {(
            [
              { id: "description", label: "Job Description", icon: FileText },
              { id: "schedule", label: "Deadline & Visibility", icon: Calendar },
              ...(item.requisition
                ? [{ id: "rubric" as const, label: "AI Screening Rubric", icon: Sliders }]
                : []),
              {
                id: "questions",
                label: `Screening Questions (${questionList.length})`,
                icon: HelpCircle,
              },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setError(null);
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-4 py-3 text-xs font-semibold transition-colors ${
                  active
                    ? "border-orange-600 text-orange-700 bg-white"
                    : "border-transparent text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Alerts */}
        {error && (
          <div role="alert" className="mx-6 mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="mx-6 mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
            {notice}
          </div>
        )}

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {tab === "description" && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Role Title *
                  </label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Department *
                  </label>
                  <input
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Product Line
                  </label>
                  <input
                    value={productLine}
                    onChange={(e) => setProductLine(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Location
                  </label>
                  <input
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Reports To
                  </label>
                  <input
                    value={reportsTo}
                    onChange={(e) => setReportsTo(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Work Arrangement
                  </label>
                  <select
                    value={workArrangement}
                    onChange={(e) =>
                      setWorkArrangement(e.target.value as "on_site" | "hybrid" | "remote")
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="on_site">On-site</option>
                    <option value="hybrid">Hybrid</option>
                    <option value="remote">Remote</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Work Pattern
                  </label>
                  <input
                    value={workPattern}
                    onChange={(e) => setWorkPattern(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Engagement Type
                  </label>
                  <input
                    value={engagement}
                    onChange={(e) => setEngagement(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                  About Quantum Forge Labs (Intro Mission)
                </label>
                <textarea
                  rows={3}
                  value={aboutQfl}
                  onChange={(e) => setAboutQfl(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                  Role Overview *
                </label>
                <textarea
                  rows={3}
                  value={overview}
                  onChange={(e) => setOverview(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
                />
              </div>

              {/* Responsibilities Sections */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Key Responsibilities ({responsibilities.length} sections)
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setResponsibilities([
                        ...responsibilities,
                        { section: "New Responsibility Area", items: [""] },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700"
                  >
                    <Plus className="h-3 w-3" /> Add Section
                  </button>
                </div>

                {responsibilities.map((sec, sIdx) => (
                  <div key={sIdx} className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5">
                    <div className="flex items-center gap-2">
                      <input
                        value={sec.section}
                        onChange={(e) => {
                          const next = [...responsibilities];
                          next[sIdx] = { ...next[sIdx], section: e.target.value };
                          setResponsibilities(next);
                        }}
                        placeholder="Section heading"
                        className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-900"
                      />
                      {responsibilities.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setResponsibilities(responsibilities.filter((_, i) => i !== sIdx))
                          }
                          aria-label="Remove section"
                          className="rounded p-1.5 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="space-y-2">
                      {sec.items.map((bullet, bIdx) => (
                        <div key={bIdx} className="flex items-start gap-2">
                          <textarea
                            rows={2}
                            value={bullet}
                            onChange={(e) => {
                              const next = [...responsibilities];
                              const items = [...next[sIdx].items];
                              items[bIdx] = e.target.value;
                              next[sIdx] = { ...next[sIdx], items };
                              setResponsibilities(next);
                            }}
                            placeholder="Responsibility bullet..."
                            className="flex-1 rounded-md border border-slate-300 p-2 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const next = [...responsibilities];
                              next[sIdx] = {
                                ...next[sIdx],
                                items: next[sIdx].items.filter((_, i) => i !== bIdx),
                              };
                              setResponsibilities(next);
                            }}
                            aria-label="Remove bullet"
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          const next = [...responsibilities];
                          next[sIdx] = { ...next[sIdx], items: [...next[sIdx].items, ""] };
                          setResponsibilities(next);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-700 hover:text-orange-800"
                      >
                        <Plus className="h-3 w-3" /> Add bullet
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                  Decision Authority
                </label>
                <textarea
                  rows={2}
                  value={decisionAuthority}
                  onChange={(e) => setDecisionAuthority(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
                />
              </div>

              {/* Required Qualifications */}
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Required Qualifications &amp; Experience *
                  </h3>
                  <button
                    type="button"
                    onClick={() => setRequiredQuals([...requiredQuals, ""])}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-700"
                  >
                    <Plus className="h-3 w-3" /> Add requirement
                  </button>
                </div>
                {requiredQuals.map((q, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <textarea
                      rows={2}
                      value={q}
                      onChange={(e) => {
                        const next = [...requiredQuals];
                        next[i] = e.target.value;
                        setRequiredQuals(next);
                      }}
                      className="flex-1 rounded-md border border-slate-300 bg-white p-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setRequiredQuals(requiredQuals.filter((_, idx) => idx !== i))}
                      className="rounded p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Preferred Experience */}
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Preferred Qualifications &amp; Experience
                  </h3>
                  <button
                    type="button"
                    onClick={() => setPreferredExp([...preferredExp, ""])}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-700"
                  >
                    <Plus className="h-3 w-3" /> Add preferred item
                  </button>
                </div>
                {preferredExp.map((p, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <textarea
                      rows={2}
                      value={p}
                      onChange={(e) => {
                        const next = [...preferredExp];
                        next[i] = e.target.value;
                        setPreferredExp(next);
                      }}
                      className="flex-1 rounded-md border border-slate-300 bg-white p-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setPreferredExp(preferredExp.filter((_, idx) => idx !== i))}
                      className="rounded p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Performance Measures */}
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    How Performance Is Measured
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setPerformanceMeasures([
                        ...performanceMeasures,
                        { metric: "", description: "" },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-700"
                  >
                    <Plus className="h-3 w-3" /> Add metric
                  </button>
                </div>
                {performanceMeasures.map((m, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto] items-start">
                    <input
                      value={m.metric}
                      onChange={(e) => {
                        const next = [...performanceMeasures];
                        next[i] = { ...next[i], metric: e.target.value };
                        setPerformanceMeasures(next);
                      }}
                      placeholder="Metric name"
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold"
                    />
                    <input
                      value={m.description}
                      onChange={(e) => {
                        const next = [...performanceMeasures];
                        next[i] = { ...next[i], description: e.target.value };
                        setPerformanceMeasures(next);
                      }}
                      placeholder="How it is evaluated..."
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPerformanceMeasures(performanceMeasures.filter((_, idx) => idx !== i))
                      }
                      className="rounded p-2 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Why Join QFL
                  </label>
                  <textarea
                    rows={3}
                    value={whyJoinQfl}
                    onChange={(e) => setWhyJoinQfl(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Public Compensation Summary
                  </label>
                  <textarea
                    rows={3}
                    value={compSummary}
                    onChange={(e) => setCompSummary(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-xs"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Enugu On-Site &amp; Relocation Policy
                  </label>
                  <textarea
                    rows={2}
                    value={relocationPolicy}
                    onChange={(e) => setRelocationPolicy(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Candidate Response Timeline
                  </label>
                  <textarea
                    rows={2}
                    value={approvedTimeline}
                    onChange={(e) => setApprovedTimeline(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {tab === "schedule" && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Application Window &amp; Expiration Deadline (WAT · UTC+1)
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Set an optional opening date and an automatic expiration deadline. Once the deadline passes, the listing automatically stops accepting new applications while keeping all received applicant records safe.
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                      Opens At (WAT, optional)
                    </label>
                    <input
                      type="datetime-local"
                      value={opensAtWat}
                      onChange={(e) => setOpensAtWat(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Leave blank to open immediately when published.
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                      Application Deadline / Expires At (WAT)
                    </label>
                    <input
                      type="datetime-local"
                      value={closesAtWat}
                      onChange={(e) => setClosesAtWat(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[7, 14, 30].map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setClosesAtWat(addDaysWatInput(d))}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:border-orange-400 hover:text-orange-700"
                        >
                          +{d} days
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setClosesAtWat("")}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-500 hover:text-slate-900"
                      >
                        No deadline
                      </button>
                    </div>
                  </div>
                </div>

                {canPublish && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSaveSchedule("window")}
                      className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0b1117] px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Save Deadline &amp; Window
                    </button>
                    {item.posting.state === "draft" && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSaveSchedule(opensAtWat ? "schedule" : "publish")}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-4 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {opensAtWat ? "Schedule Opening" : "Publish Now"}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Public Visibility & Non-Destructive Removal from Public View */}
              {canPublish && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">
                    Public Visibility Controls (Non-Destructive)
                  </h3>
                  <p className="text-xs text-slate-600">
                    Pause keeps the description visible. Close ends intake. Use Unlist in Jobs to hide the page entirely. All three preserve applicant records.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {item.effectiveStatus === "open" && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSaveSchedule("pause")}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 text-xs font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        Pause applications
                      </button>
                    )}
                    {item.effectiveStatus === "paused" && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSaveSchedule("resume")}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 text-xs font-semibold text-white hover:bg-orange-700"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Resume Public Intake
                      </button>
                    )}
                    {(item.posting.state === "open" || item.posting.state === "paused") && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSaveSchedule("close")}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 text-xs font-semibold text-red-900 hover:bg-red-100"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Close Applications
                      </button>
                    )}
                    {(item.effectiveStatus === "closed" || item.posting.state === "withdrawn") && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSaveSchedule("reopen")}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 text-xs font-semibold text-white hover:bg-teal-800"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reopen Listing
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Headcount Target */}
              {item.requisition && canPublish && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">Approved Headcount Target</h3>
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      min={Math.max(1, item.requisition.headcountFilled)}
                      max={500}
                      value={headcountTarget}
                      onChange={(e) => setHeadcountTarget(Number(e.target.value))}
                      className="w-28 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold tabular-nums"
                    />
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleAdjustHeadcount}
                      className="min-h-[38px] rounded-lg border border-slate-300 bg-slate-50 px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      Update Headcount
                    </button>
                    <span className="text-xs text-slate-500">
                      Currently {item.requisition.headcountFilled} filled
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "rubric" && item.requisition && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Editable Before &amp; After Approval
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Saving creates a new versioned rubric (v{(latestRubric?.versionNumber || 0) + 1}) so previous evaluations keep their historical audit trail.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold tabular-nums ${
                      totalWeight === 100
                        ? "bg-emerald-100 text-emerald-900"
                        : "bg-red-100 text-red-900"
                    }`}
                  >
                    Total Weight: {totalWeight}% / 100%
                  </span>
                  {totalWeight !== 100 && (
                    <button
                      type="button"
                      onClick={handleAutoBalanceWeights}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Auto-balance
                    </button>
                  )}
                </div>
              </div>

              {/* Thresholds */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Strong Fit Threshold (%)
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={95}
                    value={strongFitThreshold}
                    onChange={(e) => setStrongFitThreshold(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                    Potential Fit Threshold (%)
                  </label>
                  <input
                    type="number"
                    min={30}
                    max={85}
                    value={potentialFitThreshold}
                    onChange={(e) => setPotentialFitThreshold(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>

              {/* Scored Criteria */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Scored Criteria ({criteria.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setCriteria([
                        ...criteria,
                        {
                          key: `criterion_${criteria.length + 1}`,
                          name: "",
                          weight: Math.max(5, 100 - totalWeight),
                          evidenceGuide: "",
                          anchors: {
                            "0": "No relevant evidence provided",
                            "1": "Minimal or indirect exposure",
                            "2": "Solid hands-on experience in similar scope",
                            "3": "Strong independent delivery with measurable results",
                            "4": "Exceptional benchmark leadership and verified outcomes",
                          },
                          keywordsText: "",
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700"
                  >
                    <Plus className="h-3 w-3" /> Add Criterion
                  </button>
                </div>

                {criteria.map((c, idx) => (
                  <div key={idx} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <div className="grid gap-3 sm:grid-cols-[1fr_110px_auto] items-end">
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-500">
                          Criterion Name
                        </label>
                        <input
                          value={c.name}
                          onChange={(e) => {
                            const next = [...criteria];
                            next[idx] = { ...next[idx], name: e.target.value };
                            setCriteria(next);
                          }}
                          placeholder="e.g. SMT line commissioning & stabilisation"
                          className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm font-semibold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-slate-500">
                          Weight (%)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={c.weight}
                          onChange={(e) => {
                            const next = [...criteria];
                            next[idx] = { ...next[idx], weight: Number(e.target.value) };
                            setCriteria(next);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm font-bold tabular-nums"
                        />
                      </div>
                      {criteria.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setCriteria(criteria.filter((_, i) => i !== idx))}
                          aria-label="Remove criterion"
                          className="rounded-md p-2 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500">
                        AI Evidence Guide
                      </label>
                      <textarea
                        rows={2}
                        value={c.evidenceGuide}
                        onChange={(e) => {
                          const next = [...criteria];
                          next[idx] = { ...next[idx], evidenceGuide: e.target.value };
                          setCriteria(next);
                        }}
                        placeholder="What verifiable evidence should the AI look for in CVs & answers?"
                        className="mt-1 w-full rounded-md border border-slate-300 p-2 text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500">
                        Keywords (comma-separated)
                      </label>
                      <input
                        value={c.keywordsText}
                        onChange={(e) => {
                          const next = [...criteria];
                          next[idx] = { ...next[idx], keywordsText: e.target.value };
                          setCriteria(next);
                        }}
                        placeholder="SMT, AOI, SPI, reflow, yield, commissioning"
                        className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* Must-Haves */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Must-Have Requirements ({mustHaves.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setMustHaves([
                        ...mustHaves,
                        {
                          key: `must_have_${mustHaves.length + 1}`,
                          label: "",
                          description: "",
                          minYears: 0,
                          keywordsText: "",
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-700"
                  >
                    <Plus className="h-3 w-3" /> Add Must-Have
                  </button>
                </div>

                {mustHaves.map((m, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        value={m.label}
                        onChange={(e) => {
                          const next = [...mustHaves];
                          next[idx] = { ...next[idx], label: e.target.value };
                          setMustHaves(next);
                        }}
                        placeholder="Must-have label"
                        className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                      />
                      <input
                        type="number"
                        min={0}
                        max={40}
                        value={m.minYears}
                        onChange={(e) => {
                          const next = [...mustHaves];
                          next[idx] = { ...next[idx], minYears: Number(e.target.value) };
                          setMustHaves(next);
                        }}
                        title="Minimum years experience (optional)"
                        className="w-20 rounded-md border border-slate-300 px-2 py-1.5 text-xs tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() => setMustHaves(mustHaves.filter((_, i) => i !== idx))}
                        className="rounded p-1.5 text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <input
                      value={m.description}
                      onChange={(e) => {
                        const next = [...mustHaves];
                        next[idx] = { ...next[idx], description: e.target.value };
                        setMustHaves(next);
                      }}
                      placeholder="Verification requirement description"
                      className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                  Change Summary (Audit Note)
                </label>
                <input
                  value={rubricChangeSummary}
                  onChange={(e) => setRubricChangeSummary(e.target.value)}
                  placeholder="e.g. Increased weighting on local team handover and added AOI verification"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
          )}

          {tab === "questions" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-600">
                  Add, edit, reorder, or remove role-specific evaluation screening questions. Private grading guidance is shown only to staff and the AI evaluator — never to candidates.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setQuestionList([
                      ...questionList,
                      {
                        type: "long_text",
                        prompt: "",
                        helpText: "",
                        optionsText: "",
                        required: true,
                        maxLength: 2500,
                        minVal: undefined, maxVal: undefined,
                        privateGradingGuidance: "",
                        criterionKey: "",
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0b1117] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Evaluation Question
                </button>
              </div>

              {questionList.map((q, idx) => (
                <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-slate-700">
                      Question {idx + 1}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={q.type}
                        onChange={(e) => {
                          const next = [...questionList];
                          next[idx] = {
                            ...next[idx],
                            type: e.target.value as typeof q.type,
                          };
                          setQuestionList(next);
                        }}
                        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="long_text">Long text</option>
                        <option value="short_text">Short text</option>
                        <option value="numeric">Numeric</option>
                        <option value="single_choice">Single choice</option>
                        <option value="multi_choice">Multiple choice</option>
                      </select>
                      <label className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 px-2">
                        <input
                          type="checkbox"
                          checked={q.required}
                          onChange={(e) => {
                            const next = [...questionList];
                            next[idx] = { ...next[idx], required: e.target.checked };
                            setQuestionList(next);
                          }}
                        />
                        Required
                      </label>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => {
                          const next = [...questionList];
                          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                          setQuestionList(next);
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-white disabled:opacity-30"
                        aria-label="Move up"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === questionList.length - 1}
                        onClick={() => {
                          const next = [...questionList];
                          [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                          setQuestionList(next);
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-white disabled:opacity-30"
                        aria-label="Move down"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      {questionList.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setQuestionList(questionList.filter((_, i) => i !== idx))
                          }
                          className="rounded p-1 text-red-600 hover:bg-red-50"
                          aria-label="Remove question"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500">
                      Question Prompt *
                    </label>
                    <textarea
                      rows={2}
                      value={q.prompt}
                      onChange={(e) => {
                        const next = [...questionList];
                        next[idx] = { ...next[idx], prompt: e.target.value };
                        setQuestionList(next);
                      }}
                      placeholder="Ask for verifiable scope, decisions, metrics, or trade-offs..."
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2 text-xs"
                    />
                  </div>

                  {(q.type === "single_choice" || q.type === "multi_choice") && (
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500">
                        Choices (one per line, minimum 2)
                      </label>
                      <textarea
                        rows={3}
                        value={q.optionsText}
                        onChange={(e) => {
                          const next = [...questionList];
                          next[idx] = { ...next[idx], optionsText: e.target.value };
                          setQuestionList(next);
                        }}
                        placeholder={"Option A\nOption B\nOption C"}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2 text-xs"
                      />
                    </div>
                  )}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500">
                        Candidate Help Text (public)
                      </label>
                      <textarea
                        rows={3}
                        value={q.helpText}
                        onChange={(e) => {
                          const next = [...questionList];
                          next[idx] = { ...next[idx], helpText: e.target.value };
                          setQuestionList(next);
                        }}
                        placeholder="Optional guidance shown under the input"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words resize-y"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500">
                        Private AI / Reviewer Grading Guidance
                      </label>
                      <textarea
                        rows={3}
                        value={q.privateGradingGuidance}
                        onChange={(e) => {
                          const next = [...questionList];
                          next[idx] = { ...next[idx], privateGradingGuidance: e.target.value };
                          setQuestionList(next);
                        }}
                        placeholder="Internal evaluation criteria (never public)"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words resize-y"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Close
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {(tab === "description" || tab === "questions") && canPublish && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDescriptionAndQuestions}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving
                  ? "Saving…"
                  : tab === "questions"
                    ? "Save Screening Questions"
                    : "Save Job Description"}
              </button>
            )}

            {tab === "rubric" && canEditRubric && (
              <>
                <button
                  type="button"
                  disabled={saving || totalWeight !== 100}
                  onClick={() => handleSaveRubric(false)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                >
                  Save Draft
                </button>
                {canApproveRubric && (
                  <button
                    type="button"
                    disabled={saving || totalWeight !== 100}
                    onClick={() => handleSaveRubric(true)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {saving ? "Saving…" : "Save & Approve Rubric"}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
