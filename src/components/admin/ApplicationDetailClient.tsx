"use client";

import { staffFetch } from "@/lib/passkey-client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CvPdfPreview } from "./CvPdfPreview";
import { sanitizeExternalHref } from "@/lib/security/url-safety";
import {
  ArrowLeft,
  Maximize2,
  X,
  Download,
  FileText,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Mail,
  ShieldCheck,
  UserCheck,
  MessageSquare,
  History,
  Lock,
} from "lucide-react";

interface EvaluationItem {
  id: string;
  status: string;
  computedScore: number | null;
  tier: string | null;
  promptInjectionFlag: boolean;
  promptInjectionNote: string | null;
  mustHaveResults: Array<{ key: string; label: string; status: string; evidence?: string }>;
  criterionRatings: Array<{
    criterionKey: string;
    criterionName: string;
    weight: number;
    rating: number | null;
    status: string;
    rationale: string;
    excerpts: Array<{ source: string; quote: string; verified: boolean }>;
  }>;
  missingEvidence: string[];
  summary: string | null;
  reviewerQuestions: string[];
  modelName: string;
  promptVersion: string;
  tokensUsed: number;
  costUsdCents: number;
  errorMessage: string | null;
  createdAt: string;
}

interface DetailPayload {
  application: {
    id: string;
    receiptRef: string;
    intakeType: string;
    stage: string;
    version: number;
    aiOptOut: boolean;
    effectiveScore: number | null;
    effectiveTier: string | null;
    overrideScore: number | null;
    overrideTier: string | null;
    flags: string[];
    tags: string[];
    assignedReviewerId: string | null;
    shortNote: string;
    coverLetter: string | null;
    availability: {
      startDate?: string;
      canWorkOnSiteEnugu?: string;
      canTravelOrShift?: string;
      relocationNote?: string;
    };
    links: {
      linkedin?: string;
      github?: string;
      portfolio?: string;
      other?: string;
    };
    contactSnapshot: {
      fullName: string;
      email: string;
      phone: string;
      city: string;
      country: string;
    };
    createdAt: string;
  };
  posting: {
    id: string;
    slug: string;
    intakeType: string;
    state: string;
    versionNumber: number;
    title: string;
    department: string;
  };
  requisition: {
    id: string;
    reference: string;
    title: string;
    headcountTarget: number;
    headcountFilled: number;
    status: string;
  } | null;
  answers: Array<{
    id: string;
    questionId: string;
    questionPromptSnapshot: string;
    answerValue: string | number | string[];
  }>;
  document: {
    id: string;
    originalFilename: string;
    detectedMime: string;
    sizeBytes: number;
    scanStatus: string;
    scanNote: string | null;
    extractionQuality: string | null;
    parsedProfile: {
      estimatedYearsExperience?: number | null;
      roles?: Array<{ title: string; company: string; duration?: string }>;
      education?: string[];
      skills?: string[];
      achievements?: string[];
      unknowns?: string[];
    } | null;
    extractedText: string | null;
    canDownload: boolean;
  } | null;
  evaluations: EvaluationItem[];
  overrides: Array<{
    id: string;
    previousScore: number | null;
    newScore: number;
    previousTier: string | null;
    newTier: string;
    reason: string;
    actorName: string;
    createdAt: string;
  }>;
  notes: Array<{
    id: string;
    category: string;
    body: string;
    actorName: string;
    createdAt: string;
  }>;
  stageHistory: Array<{
    id: string;
    fromStage: string | null;
    toStage: string;
    reason: string | null;
    recommendation: string | null;
    actorName: string;
    createdAt: string;
  }>;
  references: Array<{
    id: string;
    refereeName: string;
    refereeRelationship: string;
    refereeEmail: string;
    status: string;
    response: {
      relationshipConfirmed?: string;
      workedTogetherDates?: string;
      rolePerformanceSummary?: string;
      strengths?: string;
      developmentAreas?: string;
      concerns?: string;
      wouldRehire?: string;
      declined?: boolean;
      declineReason?: string;
    } | null;
    respondedAt: string | null;
  }>;
  verifications: Array<{
    id: string;
    claimType: string;
    claimText: string;
    status: string;
    sourceUrl: string | null;
    confidence: string;
    evidence: string;
    rationale: string;
    retrievedAt: string;
  }>;
  emails: Array<{
    id: string;
    templateName: string;
    subject: string;
    status: string;
    createdAt: string;
  }>;
  reapplyBlocks?: Array<{
    id: string;
    scope: string;
    postingId: string | null;
    reason: string;
    blockedByName: string;
    blockedAt: string;
    liftedAt: string | null;
    liftReason: string | null;
  }>;
}

const STAGES = [
  "new",
  "shortlisted",
  "interview",
  "offer",
  "hired",
  "rejected",
  "removed",
  "disqualified",
  "declined",
  "withdrawn",
] as const;

function formatAnswerValue(val: string | number | string[]): string {
  if (Array.isArray(val)) return val.join(", ");
  if (val === null || val === undefined) return "";
  return String(val);
}

function maskEmailAddress(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "••••";
  const prefix = (local || "").slice(0, 2);
  return `${prefix}•••@${domain}`;
}

function maskPhoneNumber(phone: string): string {
  const clean = phone.trim();
  if (clean.length <= 4) return "••••";
  return `${clean.slice(0, 4)}••••${clean.slice(-2)}`;
}

export function ApplicationDetailClient({
  initialDetail,
  canDecide,
  canAddNotes = true,
  canViewPosInterest = true,
}: {
  initialDetail: DetailPayload;
  canDecide: boolean;
  canAddNotes?: boolean;
  canViewPosInterest?: boolean;
}) {
  const router = useRouter();
  const reader = useRef<HTMLDialogElement>(null);
  const [readerMode, setReaderMode] = useState<"pdf" | "text" | null>(null);
  const [detail, setDetail] = useState<DetailPayload>(initialDetail);
  const [contactRevealed, setContactRevealed] = useState(false);
  const [banner, setBanner] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Stage transition state
  const [toStage, setToStage] = useState(detail.application.stage);
  const [stageReason, setStageReason] = useState("");
  const [stageRec, setStageRec] = useState("");

  // Override state
  const [ovrScore, setOvrScore] = useState(String(detail.application.effectiveScore ?? 75));
  const [ovrTier, setOvrTier] = useState(detail.application.effectiveTier || "potential_fit");
  const [ovrReason, setOvrReason] = useState("");

  // Note state
  const [noteBody, setNoteBody] = useState("");
  const [noteCategory, setNoteCategory] = useState<"review" | "interview" | "correction" | "general">("review");

  // Email composer state
  const [emailTemplate, setEmailTemplate] = useState<"shortlist_update" | "interview_invite" | "rejection_notice">(
    "shortlist_update"
  );
  const [emailMessage, setEmailMessage] = useState("");
  const [emailPreview, setEmailPreview] = useState<{ subject: string; textBody: string } | null>(null);

  // Referee request state
  const [refName, setRefName] = useState("");
  const [refRel, setRefRel] = useState("");
  const [refEmail, setRefEmail] = useState("");
  const [refPerm, setRefPerm] = useState(false);

  const refreshDetail = async () => {
    const res = await fetch(`/api/v1/pro-admin/applications/${detail.application.id}`, { cache: "no-store" });
    if (res.ok) {
      const next = (await res.json()) as DetailPayload;
      setDetail(next);
      setToStage(next.application.stage);
    }
    router.refresh();
  };

  const postAction = async (payload: Record<string, unknown>, okMsg: string) => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await staffFetch(`/api/v1/pro-admin/applications/${detail.application.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "Action failed.");
      setBanner({ tone: "ok", text: okMsg });
      await refreshDetail();
      return data;
    } catch (e) {
      setBanner({ tone: "err", text: e instanceof Error ? e.message : "Operation failed." });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const latestEval = detail.evaluations[0] ?? null;
  const rawLinks = detail.application.links || {};
  const links = {
    linkedin: sanitizeExternalHref(rawLinks.linkedin),
    github: sanitizeExternalHref(rawLinks.github),
    portfolio: sanitizeExternalHref(rawLinks.portfolio),
    other: sanitizeExternalHref(rawLinks.other),
  };
  const avail = detail.application.availability || {};
  const cv = detail.document;
  const downloadUrl = cv?.canDownload ? `/api/v1/pro-admin/documents/${cv.id}/download` : null;
  const hasPdf = Boolean(downloadUrl && cv?.detectedMime === "application/pdf");

  function openReader(mode: "pdf" | "text") {
    setReaderMode(mode);
    reader.current?.showModal();
  }

  const readButton = downloadUrl && (hasPdf || cv?.extractedText) ? (
    <button type="button" className="read-cv" aria-haspopup="dialog" onClick={() => openReader(hasPdf ? "pdf" : "text")}>
      <FileText size={16} aria-hidden="true" /> Read CV
    </button>
  ) : null;

  return (
    <div className="candidate space-y-6">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <Link
            href={
              detail.application.intakeType === "interest" && canViewPosInterest
                ? "/pro-admin/interest"
                : "/pro-admin/applications"
            }
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-orange-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to {detail.application.intakeType === "interest" && canViewPosInterest ? "POS Interest Queue" : "Applicant Inbox"}
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            {detail.application.contactSnapshot.fullName}
          </h1>
          <p className="text-sm text-slate-600">
            {detail.posting.title} · <span className="font-mono text-xs">{detail.application.receiptRef}</span>
            {detail.requisition && (
              <>
                {" "}
                · Headcount {detail.requisition.headcountFilled}/{detail.requisition.headcountTarget} filled
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {readButton}
          <span className="rounded-full bg-[#0b1117] px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider text-white">
            Stage: {detail.application.stage}
          </span>
          <span className="rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-bold tabular-nums text-slate-900">
            Score: {detail.application.effectiveScore !== null ? `${detail.application.effectiveScore}/100` : "Unscored"}
          </span>
        </div>
      </div>

      {banner && (
        <div
          role={banner.tone === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            banner.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Split Pane */}
      <div className="grid gap-6 xl:grid-cols-12 items-start">
        {/* LEFT PANE: Candidate profile, CV, Extracted Text, Answers */}
        <div className="xl:col-span-6 space-y-6">
          {/* Contact, Availability & Links */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900">Candidate profile</h2>
              <button
                type="button"
                onClick={() => {
                  if (!contactRevealed) {
                    setContactRevealed(true);
                    void fetch(`/api/v1/pro-admin/applications/${detail.application.id}`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "reveal_contact" }),
                    }).catch(() => {});
                  } else {
                    setContactRevealed(false);
                  }
                }}
                className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
              >
                {contactRevealed ? "Mask contact" : "Reveal contact (audited)"}
              </button>
            </div>
            <dl className="grid sm:grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs font-semibold uppercase text-slate-500">Email</dt>
                <dd className="text-slate-900 break-all">
                  {contactRevealed
                    ? detail.application.contactSnapshot.email
                    : maskEmailAddress(detail.application.contactSnapshot.email)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-slate-500">Phone</dt>
                <dd className="text-slate-900">
                  {contactRevealed
                    ? detail.application.contactSnapshot.phone
                    : maskPhoneNumber(detail.application.contactSnapshot.phone)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-slate-500">Location</dt>
                <dd className="text-slate-900">
                  {detail.application.contactSnapshot.city}, {detail.application.contactSnapshot.country}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase text-slate-500">AI Screening Choice</dt>
                <dd className="text-slate-900">
                  {detail.application.aiOptOut ? "Opted out (Human manual review only)" : "Standard AI-assisted screening"}
                </dd>
              </div>
              {avail.startDate && (
                <div>
                  <dt className="text-xs font-semibold uppercase text-slate-500">Availability / Start Date</dt>
                  <dd className="text-slate-900">{avail.startDate}</dd>
                </div>
              )}
              {avail.canWorkOnSiteEnugu && (
                <div>
                  <dt className="text-xs font-semibold uppercase text-slate-500">On-Site Enugu Readiness</dt>
                  <dd className="text-slate-900 capitalize">{avail.canWorkOnSiteEnugu}</dd>
                </div>
              )}
            </dl>

            {detail.application.shortNote && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
                <p className="font-semibold uppercase text-slate-500">Candidate Summary Note</p>
                <p className="text-slate-800 whitespace-pre-wrap">{detail.application.shortNote}</p>
              </div>
            )}

            {detail.application.coverLetter && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
                <p className="font-semibold uppercase text-slate-500">Cover Letter</p>
                <p className="text-slate-800 whitespace-pre-wrap">{detail.application.coverLetter}</p>
              </div>
            )}

            {(links.linkedin || links.github || links.portfolio || links.other) && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 text-xs">
                {links.linkedin && (
                  <a
                    href={links.linkedin}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-slate-200 px-2.5 py-1 font-medium text-teal-800 hover:bg-teal-50"
                  >
                    LinkedIn ↗
                  </a>
                )}
                {links.github && (
                  <a
                    href={links.github}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-slate-200 px-2.5 py-1 font-medium text-teal-800 hover:bg-teal-50"
                  >
                    GitHub ↗
                  </a>
                )}
                {links.portfolio && (
                  <a
                    href={links.portfolio}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-slate-200 px-2.5 py-1 font-medium text-teal-800 hover:bg-teal-50"
                  >
                    Portfolio ↗
                  </a>
                )}
                {links.other && (
                  <a
                    href={links.other}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-slate-200 px-2.5 py-1 font-medium text-teal-800 hover:bg-teal-50"
                  >
                    Profile Link ↗
                  </a>
                )}
              </div>
            )}
          </section>

          <section className="cv-panel rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2"><FileText size={19} aria-hidden="true" /> Candidate CV</h2>
              {downloadUrl ? (
                <div className="flex flex-wrap items-center gap-2">
                  {readButton}
                  <a href={downloadUrl} className="download-cv">
                    <Download size={15} aria-hidden="true" /> Download original
                  </a>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                  <Lock size={15} aria-hidden="true" /> Download restricted
                </span>
              )}
            </div>

            {detail.document ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="font-mono">{detail.document.originalFilename}</span>
                  <span>·</span>
                  <span>{Math.round(detail.document.sizeBytes / 1024)} KB</span>
                  <span>·</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-semibold ${
                      detail.document.scanStatus === "clean"
                        ? "bg-emerald-50 text-emerald-800"
                        : "bg-red-50 text-red-800"
                    }`}
                  >
                    Scan: {detail.document.scanStatus}
                  </span>
                  {detail.document.extractionQuality && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                      Extraction: {detail.document.extractionQuality}
                    </span>
                  )}
                </div>

                {detail.document.parsedProfile && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-2 text-xs">
                    {detail.document.parsedProfile.estimatedYearsExperience !== null &&
                      detail.document.parsedProfile.estimatedYearsExperience !== undefined && (
                        <div>
                          <span className="font-semibold text-slate-700">Estimated experience: </span>
                          <span className="text-slate-600">
                            {detail.document.parsedProfile.estimatedYearsExperience} years
                          </span>
                        </div>
                      )}
                    {detail.document.parsedProfile.skills && detail.document.parsedProfile.skills.length > 0 && (
                      <div>
                        <span className="font-semibold text-slate-700">Extracted skills: </span>
                        <span className="text-slate-600">{detail.document.parsedProfile.skills.join(", ")}</span>
                      </div>
                    )}
                    {detail.document.parsedProfile.education && detail.document.parsedProfile.education.length > 0 && (
                      <div>
                        <span className="font-semibold text-slate-700">Education / Credentials: </span>
                        <span className="text-slate-600">{detail.document.parsedProfile.education.join("; ")}</span>
                      </div>
                    )}
                  </div>
                )}

                {detail.document.extractedText ? (
                  <div>
                    <button type="button" className="cv-preview" aria-haspopup="dialog" onClick={() => openReader("text")}>
                      Extracted text <span>Expand <Maximize2 size={14}/></span>
                    </button>
                    <div className="cv-text" tabIndex={0} role="region" aria-label="Extracted CV text">{detail.document.extractedText}</div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    {detail.document.scanStatus !== "clean"
                      ? `Blocked by security scanner (${detail.document.scanNote || detail.document.scanStatus}).`
                      : "Text preview unavailable or restricted for your role."}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm text-slate-500">No CV attached (or redacted).</p>
            )}
          </section>

          {cv && downloadUrl && (
            <dialog
              className={readerMode === "pdf" ? "cv-reader cv-pdf" : "cv-reader"}
              ref={reader}
              aria-labelledby="reader-title"
              onClose={() => setReaderMode(null)}
            >
              <header>
                <div className="min-w-0">
                  <h2 id="reader-title" className="truncate">{detail.application.contactSnapshot.fullName} · CV</h2>
                  <p className="truncate text-xs text-slate-600">{cv.originalFilename}</p>
                </div>
                <a href={downloadUrl} className="download-cv ml-auto shrink-0" aria-label="Download original CV">
                  <Download size={16} aria-hidden="true" /><span className="hidden sm:inline">Download original</span>
                </a>
                <button type="button" aria-label="Close CV" onClick={() => reader.current?.close()}><X size={20}/></button>
              </header>
              {readerMode === "pdf" && hasPdf && (
                <CvPdfPreview key={cv.id} url={downloadUrl} filename={cv.originalFilename} />
              )}
              {readerMode === "text" && (
                <div className="cv-transcript">
                  <p className="eyebrow">Extracted text</p>
                  <p className="whitespace-pre-wrap">{cv.extractedText}</p>
                </div>
              )}
            </dialog>
          )}

          {/* Role-Specific Screening Answers */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              Screening Question Answers ({detail.answers.length})
            </h2>
            {detail.answers.length === 0 ? (
              <p className="text-sm text-slate-500">No screening questions answered.</p>
            ) : (
              <div className="space-y-3">
                {detail.answers.map((ans) => (
                  <div key={ans.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                    <p className="text-xs font-semibold text-slate-700">{ans.questionPromptSnapshot}</p>
                    <p className="mt-1.5 text-sm text-slate-900 whitespace-pre-wrap">
                      {formatAnswerValue(ans.answerValue)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Professional Claim Verification */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-900">Claim &amp; Profile Verification</h2>
              </div>
              {canDecide && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void postAction({ action: "verify_claims" }, "Claim verification queued.")}
                  className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Run Public Link Check
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Neutral checks only — missing public profiles never penalise candidate fit scores.
            </p>
            {detail.verifications.length === 0 ? (
              <p className="text-xs text-slate-500">No verification checks run yet.</p>
            ) : (
              <ul className="space-y-2">
                {detail.verifications.map((v) => (
                  <li key={v.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 uppercase">{v.claimType}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                        {v.status}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-700 break-all">{v.claimText}</p>
                    {v.evidence && <p className="mt-1 text-slate-600">{v.evidence}</p>}
                    {v.rationale && <p className="mt-0.5 text-slate-500">{v.rationale}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* RIGHT PANE: AI Rubric, Human Override, Stage Workflow, Email, Referees, Notes, Audit */}
        <div className="xl:col-span-6 space-y-6">
          {/* AI Advisory Evaluation */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-orange-600" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-900">AI assessment · Advisory only</h2>
              </div>
              {canDecide && !detail.application.aiOptOut && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void postAction({ action: "rerun" }, "AI re-evaluation queued.")}
                  className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Rerun AI
                </button>
              )}
            </div>

            {detail.application.aiOptOut ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                Candidate opted out of AI-assisted screening. Automated scoring is disabled; review CV and answers directly.
              </div>
            ) : latestEval ? (
              <div className="space-y-4">
                {latestEval.promptInjectionFlag && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-bold">Prompt-injection text detected in document</p>
                      <p>
                        {latestEval.promptInjectionNote ||
                          "Embedded instructions were ignored and flagged for human review without automatic score penalty."}
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="rounded-lg bg-slate-900 px-3 py-1.5 font-bold text-white tabular-nums">
                    AI Score: {latestEval.computedScore !== null ? `${latestEval.computedScore}/100` : "Needs Review"}
                  </span>
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 font-semibold text-slate-800">
                    Tier: {latestEval.tier || "—"}
                  </span>
                  <span className="text-slate-500">
                    Model: {latestEval.modelName} · Run #{detail.evaluations.length}
                  </span>
                </div>

                {latestEval.summary && (
                  <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
                    {latestEval.summary}
                  </p>
                )}

                {latestEval.errorMessage && (
                  <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
                    {latestEval.errorMessage}
                  </p>
                )}

                {/* Must-Have Checks */}
                {Array.isArray(latestEval.mustHaveResults) && latestEval.mustHaveResults.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Must-Have Qualifications
                    </p>
                    {latestEval.mustHaveResults.map((mh) => (
                      <div key={mh.key} className="rounded-lg border border-slate-200 p-2.5 text-xs flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">{mh.label}</p>
                          {mh.evidence && <p className="text-slate-600 mt-0.5">{mh.evidence}</p>}
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            mh.status === "met"
                              ? "bg-emerald-50 text-emerald-800"
                              : mh.status === "unmet"
                              ? "bg-red-50 text-red-800"
                              : "bg-amber-50 text-amber-800"
                          }`}
                        >
                          {mh.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Criterion Breakdown */}
                <div className="space-y-2.5">
                  {(latestEval.criterionRatings || []).map((c) => {
                    const excerpts = c.excerpts || [];
                    const allVerified = excerpts.length > 0 && excerpts.every((ex) => ex.verified);
                    return (
                      <div key={c.criterionKey} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">
                            {c.criterionName} <span className="font-normal text-slate-500">({c.weight}%)</span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            {allVerified ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                Quote verified
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                Needs evidence
                              </span>
                            )}
                            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-900">
                              {c.rating !== null ? `${c.rating}/4` : "Unknown"}
                            </span>
                          </div>
                        </div>
                        {excerpts.map((ex, i) => (
                          <blockquote key={i} className="border-l-2 border-orange-400 pl-2.5 text-slate-700 italic">
                            &ldquo;{ex.quote}&rdquo;{" "}
                            <span className="not-italic text-[10px] font-semibold text-slate-500">
                              ({ex.source})
                            </span>
                          </blockquote>
                        ))}
                        {c.rationale && <p className="text-slate-600">{c.rationale}</p>}
                      </div>
                    );
                  })}
                </div>

                {Array.isArray(latestEval.missingEvidence) && latestEval.missingEvidence.length > 0 && (
                  <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs">
                    <p className="font-bold text-amber-900 mb-1">Missing / Unclear Evidence</p>
                    <ul className="list-disc pl-4 space-y-1 text-amber-900">
                      {latestEval.missingEvidence.map((m, idx) => (
                        <li key={idx}>{m}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {Array.isArray(latestEval.reviewerQuestions) && latestEval.reviewerQuestions.length > 0 && (
                  <div className="rounded-lg bg-teal-50/70 border border-teal-200 p-3 text-xs">
                    <p className="font-bold text-teal-900 mb-1">Suggested Interview Probes</p>
                    <ul className="list-disc pl-4 space-y-1 text-teal-900">
                      {latestEval.reviewerQuestions.map((p, idx) => (
                        <li key={idx}>{p}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm text-slate-500">Evaluation pending or not yet generated.</p>
            )}

            {/* Human Override Form */}
            {canDecide && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void postAction(
                    {
                      action: "override",
                      newScore: Number(ovrScore),
                      newTier: ovrTier,
                      reason: ovrReason,
                    },
                    "Human score override saved (AI history preserved)."
                  );
                  setOvrReason("");
                }}
                className="border-t border-slate-200 pt-4 space-y-3"
              >
                <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Override score or tier
                </p>
                <div className="grid sm:grid-cols-3 gap-2">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    required
                    aria-label="Override score"
                    value={ovrScore}
                    onChange={(e) => setOvrScore(e.target.value)}
                    placeholder="Score (0-100)"
                    className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-sm"
                  />
                  <select
                    aria-label="Override tier"
                    value={ovrTier}
                    onChange={(e) => setOvrTier(e.target.value)}
                    className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
                  >
                    <option value="strong_fit">Strong Fit</option>
                    <option value="potential_fit">Potential Fit</option>
                    <option value="weak_fit">Weak Fit</option>
                    <option value="needs_review">Needs Review</option>
                  </select>
                  <button
                    type="submit"
                    disabled={busy || ovrReason.trim().length < 3}
                    className="min-h-[38px] rounded-lg bg-[#0b1117] px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Save Override
                  </button>
                </div>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={ovrReason}
                  onChange={(e) => setOvrReason(e.target.value)}
                  placeholder="Required rationale (e.g. Verified strong SMT leadership in portfolio)"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
                />
                {detail.overrides.length > 0 && (
                  <div className="text-xs text-slate-600 space-y-1">
                    {detail.overrides.map((o) => (
                      <p key={o.id}>
                        Override to <strong>{o.newScore}</strong> ({o.newTier}) by {o.actorName}: &ldquo;{o.reason}&rdquo;
                      </p>
                    ))}
                  </div>
                )}
              </form>
            )}
          </section>

          {/* Hiring stage */}
          {canDecide && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900">Hiring stage</h2>
              <p className="text-xs text-slate-500">
                Rejecting requires a reason and cancels pending interview emails. No rejection email is sent automatically. Hiring fills one approved position.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void postAction(
                    {
                      action: "stage",
                      toStage,
                      reason: stageReason || undefined,
                      recommendation: stageRec || undefined,
                      expectedVersion: detail.application.version,
                    },
                    `Stage updated to ${toStage}.`
                  );
                  setStageReason("");
                  setStageRec("");
                }}
                className="space-y-3"
              >
                <div className="grid sm:grid-cols-2 gap-3">
                  <select
                    aria-label="Hiring stage"
                    value={toStage}
                    onChange={(e) => setToStage(e.target.value)}
                    className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900"
                  >
                    {STAGES.map((s) => (
                      <option key={s} value={s}>
                        {s.charAt(0).toUpperCase() + s.slice(1)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[40px] rounded-lg bg-orange-600 px-4 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
                  >
                    Update Stage
                  </button>
                </div>
                <input
                  type="text"
                  value={stageReason}
                  onChange={(e) => setStageReason(e.target.value)}
                  placeholder="Decision reason (required for rejected)"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
                />
                <input
                  type="text"
                  value={stageRec}
                  onChange={(e) => setStageRec(e.target.value)}
                  placeholder="Optional recommendation note"
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
                />
              </form>

              {/* Non-destructive Remove from Job Offer & Disqualification Controls */}
              <div className="mt-4 border-t border-slate-200 pt-4 space-y-3">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                    Remove from Job Offer / Reapply Controls
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    All options preserve the full applicant record and audit trail — no candidate data is deleted.
                  </p>
                </div>

                {(detail.reapplyBlocks || []).filter((b) => !b.liftedAt).length > 0 && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-2 text-xs">
                    {(detail.reapplyBlocks || [])
                      .filter((b) => !b.liftedAt)
                      .map((b) => (
                        <div key={b.id} className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="font-bold text-red-900">
                              Disqualified from reapplying ({b.scope === "global" ? "All QFL roles" : "This job offer"})
                            </p>
                            <p className="text-red-800 mt-0.5">
                              Reason: &ldquo;{b.reason}&rdquo; · by {b.blockedByName}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              const liftReason = window.prompt("Reason for lifting this reapply disqualification:");
                              if (!liftReason || liftReason.trim().length < 3) return;
                              void postAction(
                                {
                                  action: "lift_disqualification",
                                  blockId: b.id,
                                  reason: liftReason.trim(),
                                },
                                "Reapply disqualification lifted (audit recorded)."
                              );
                            }}
                            className="shrink-0 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-900 hover:bg-red-100"
                          >
                            Lift block
                          </button>
                        </div>
                      ))}
                  </div>
                )}

                <div className="grid gap-2 sm:grid-cols-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const reason = stageReason.trim() || window.prompt("Reason for removing applicant from this job offer:");
                      if (!reason || reason.trim().length < 3) return;
                      void postAction(
                        {
                          action: "remove_from_offer",
                          mode: "remove_consideration",
                          reason: reason.trim(),
                        },
                        "Applicant removed from consideration (record preserved)."
                      );
                      setStageReason("");
                    }}
                    className="min-h-[38px] rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
                  >
                    Remove from offer
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const reason = stageReason.trim() || window.prompt("Reason for disqualifying applicant from reapplying to this role:");
                      if (!reason || reason.trim().length < 3) return;
                      void postAction(
                        {
                          action: "remove_from_offer",
                          mode: "disqualify_posting",
                          reason: reason.trim(),
                        },
                        "Applicant disqualified from reapplying to this role (record preserved)."
                      );
                      setStageReason("");
                    }}
                    className="min-h-[38px] rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900 hover:bg-red-100 disabled:opacity-50"
                  >
                    Disqualify (this role)
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const reason = stageReason.trim() || window.prompt("Reason for disqualifying applicant from reapplying across all QFL roles:");
                      if (!reason || reason.trim().length < 3) return;
                      void postAction(
                        {
                          action: "remove_from_offer",
                          mode: "disqualify_global",
                          reason: reason.trim(),
                        },
                        "Applicant disqualified from reapplying platform-wide (record preserved)."
                      );
                      setStageReason("");
                    }}
                    className="min-h-[38px] rounded-lg border border-red-600 bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    Disqualify (all QFL)
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Candidate Communication Composer (Explicit Preview + Confirm) */}
          {canDecide && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-orange-600" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-900">Candidate email · Preview &amp; confirm</h2>
              </div>
              <select
                value={emailTemplate}
                disabled={busy}
                onChange={(e) => {
                  setEmailTemplate(e.target.value as typeof emailTemplate);
                  setEmailPreview(null);
                }}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="shortlist_update">Shortlist Update</option>
                <option value="interview_invite">Interview Invitation</option>
                <option value="rejection_notice">Rejection Notice (Explicit Staff Send Only)</option>
              </select>
              <textarea
                rows={3}
                value={emailMessage}
                disabled={busy}
                maxLength={4000}
                placeholder={emailTemplate === "interview_invite"
                  ? "Include the date, time in WAT, venue or joining instructions."
                  : "Add a personal message for the candidate."}
                onChange={(e) => {
                  setEmailMessage(e.target.value);
                  setEmailPreview(null);
                }}
                className="w-full rounded-lg border border-slate-300 p-3 text-xs text-slate-900"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || emailMessage.trim().length < 5}
                  onClick={async () => {
                    const res = await postAction(
                      {
                        action: "email",
                        templateName: emailTemplate,
                        customMessage: emailMessage,
                        confirmSend: false,
                      },
                      "Email preview generated below."
                    );
                    if (res?.subject && res?.textBody) {
                      setEmailPreview({ subject: res.subject, textBody: res.textBody });
                    }
                  }}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  Preview Email
                </button>
                <button
                  type="button"
                  disabled={busy || !emailPreview}
                  onClick={() => {
                    void postAction(
                      {
                        action: "email",
                        templateName: emailTemplate,
                        customMessage: emailMessage,
                        confirmSend: true,
                      },
                      "Candidate email queued for delivery."
                    );
                    setEmailPreview(null);
                  }}
                  className="min-h-[38px] rounded-lg bg-[#0b1117] px-4 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Confirm &amp; Send Email
                </button>
              </div>
              {emailPreview && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                  <p className="font-bold text-slate-900">Subject: {emailPreview.subject}</p>
                  <pre className="whitespace-pre-wrap font-sans text-slate-700">{emailPreview.textBody}</pre>
                </div>
              )}
              {detail.emails.length > 0 && (
                <div className="border-t border-slate-100 pt-2.5 space-y-1">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">Message History</p>
                  {detail.emails.map((m) => (
                    <div key={m.id} className="flex items-center justify-between text-xs text-slate-600">
                      <span className="truncate">{m.subject}</span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold">{m.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Referee Requests */}
          {canDecide && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-900">Structured Reference Checks</h2>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void postAction(
                    {
                      action: "request_reference",
                      refereeName: refName,
                      refereeRelationship: refRel,
                      refereeEmail: refEmail,
                      candidatePermissionConfirmed: refPerm,
                    },
                    "Single-use referee link emailed."
                  );
                  setRefName("");
                  setRefRel("");
                  setRefEmail("");
                  setRefPerm(false);
                }}
                className="space-y-2.5"
              >
                <div className="grid sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={refName}
                    onChange={(e) => setRefName(e.target.value)}
                    placeholder="Referee name"
                    className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
                  />
                  <input
                    type="text"
                    required
                    value={refRel}
                    onChange={(e) => setRefRel(e.target.value)}
                    placeholder="Relationship"
                    className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
                  />
                  <input
                    type="email"
                    required
                    value={refEmail}
                    onChange={(e) => setRefEmail(e.target.value)}
                    placeholder="referee@company.com"
                    className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={refPerm}
                    onChange={(e) => setRefPerm(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-orange-600"
                  />
                  I confirm candidate permission was obtained before contacting this referee.
                </label>
                <button
                  type="submit"
                  disabled={busy || !refPerm}
                  className="min-h-[36px] rounded-lg bg-teal-700 px-3.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  Send Single-Use Reference Request
                </button>
              </form>
              {detail.references.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  {detail.references.map((r) => (
                    <div key={r.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900">
                          {r.refereeName} ({r.refereeRelationship})
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold">{r.status}</span>
                      </div>
                      {r.response && (
                        <div className="mt-2 space-y-1 text-slate-700">
                          {r.response.relationshipConfirmed && (
                            <p>Relationship confirmed: {r.response.relationshipConfirmed}</p>
                          )}
                          {r.response.workedTogetherDates && <p>Dates: {r.response.workedTogetherDates}</p>}
                          {r.response.rolePerformanceSummary && <p>Performance: {r.response.rolePerformanceSummary}</p>}
                          {r.response.wouldRehire && (
                            <p>Would rehire: <strong>{r.response.wouldRehire}</strong></p>
                          )}
                          {r.response.strengths && <p>Strengths: {r.response.strengths}</p>}
                          {r.response.concerns && <p>Concerns: {r.response.concerns}</p>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Notes & Stage Timeline */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-900">Internal Notes &amp; Timeline</h2>
            </div>
            {canAddNotes && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void postAction(
                    { action: "note", body: noteBody, category: noteCategory },
                    "Internal note added."
                  );
                  setNoteBody("");
                }}
                className="space-y-2"
              >
                <div className="flex gap-2">
                  <select
                    value={noteCategory}
                    onChange={(e) =>
                      setNoteCategory(e.target.value as "review" | "interview" | "correction" | "general")
                    }
                    className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    <option value="review">Review</option>
                    <option value="interview">Interview</option>
                    <option value="correction">Correction</option>
                    <option value="general">General</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={noteBody}
                    onChange={(e) => setNoteBody(e.target.value)}
                    placeholder="Add structured review note..."
                    className="flex-1 min-h-[36px] rounded-lg border border-slate-300 px-3 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy || !noteBody.trim()}
                    className="min-h-[36px] rounded-lg bg-[#0b1117] px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              </form>
            )}

            {detail.notes.length > 0 && (
              <ul className="space-y-2">
                {detail.notes.map((n) => (
                  <li key={n.id} className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs">
                    <div className="flex items-center justify-between text-slate-500">
                      <span className="font-semibold text-slate-800">
                        {n.actorName} · <span className="uppercase text-[10px]">{n.category}</span>
                      </span>
                      <span>{new Date(n.createdAt).toLocaleString("en-GB")}</span>
                    </div>
                    <p className="mt-1 text-slate-800 whitespace-pre-wrap">{n.body}</p>
                  </li>
                ))}
              </ul>
            )}

            <div className="border-t border-slate-200 pt-3">
              <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                Stage History
              </p>
              <ul className="space-y-1.5 text-xs text-slate-600">
                {detail.stageHistory.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{s.fromStage || "intake"}</strong> → <strong>{s.toStage}</strong> by {s.actorName}
                      {s.reason ? ` (${s.reason})` : ""}
                    </span>
                    <span className="text-slate-400">{new Date(s.createdAt).toLocaleString("en-GB")}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
