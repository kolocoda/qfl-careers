"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  UploadCloud,
  FileText,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  RefreshCw,
} from "lucide-react";

interface QuestionDto {
  id: string;
  position: number;
  type: string;
  prompt: string;
  helpText: string | null;
  options: string[] | null;
  required: boolean;
  maxLength: number | null;
  minVal: number | null;
  maxVal: number | null;
}

interface FormPostingProps {
  posting: {
    id: string;
    slug: string;
    postingVersionId: string;
    versionNumber: number;
    intakeType: "application" | "interest";
    title: string;
    department: string;
    location: string;
    workPattern: string;
    compensationSummary: string;
    questions: QuestionDto[];
  };
  noticeVersion: string;
}

export function ApplicationFormClient({ posting: initialPosting, noticeVersion }: FormPostingProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isInterest = initialPosting.intakeType === "interest";

  const [posting, setPosting] = useState(initialPosting);
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const stepsRef = useRef<HTMLOListElement>(null);
  const previousStep = useRef(step);

  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    stepsRef.current?.querySelector<HTMLButtonElement>('[aria-current="step"]')?.focus({ preventScroll: true });
    stepsRef.current?.scrollIntoView({ block: "start" });
  }, [step]);

  // Submission attempt & idempotency state (kept strictly in React memory — zero localStorage PII!)
  const [attempt, setAttempt] = useState<{
    attemptId: string;
    attemptToken: string;
    attemptRef: string;
  } | null>(null);
  const [idempotencyKey] = useState(() =>
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );

  // Step 1: Your details
  const [formStartedAtMs] = useState<number>(() => Date.now());
  const [honeypotWebsite, setHoneypotWebsite] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("Nigeria");
  const [startDate, setStartDate] = useState("Immediately / 2 weeks notice");
  const [canWorkOnSiteEnugu, setCanWorkOnSiteEnugu] = useState<"yes" | "relocating" | "uncertain" | "no">("yes");
  const [canTravelOrShift, setCanTravelOrShift] = useState<"yes" | "uncertain" | "no">("yes");
  const [relocationNote, setRelocationNote] = useState("");

  // Step 2: Experience, CV & Questions
  const [uploadedDoc, setUploadedDoc] = useState<{
    documentId: string;
    filename: string;
    sizeBytes: number;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [shortNote, setShortNote] = useState("");
  const [answers, setAnswers] = useState<Record<string, string | number | string[]>>({});
  const [coverLetter, setCoverLetter] = useState("");
  const [linkedin, setLinkedin] = useState("");
  const [github, setGithub] = useState("");
  const [portfolio, setPortfolio] = useState("");
  const [refName, setRefName] = useState("");
  const [refRel, setRefRel] = useState("");
  const [refEmail, setRefEmail] = useState("");
  const [refPermission, setRefPermission] = useState(false);

  // Step 3: Notice & Choices
  const [noticeAcknowledged, setNoticeAcknowledged] = useState(false);
  const [provisionalAcknowledged, setProvisionalAcknowledged] = useState(false);
  const [aiOptOut, setAiOptOut] = useState(false);
  const [futureContactConsent, setFutureContactConsent] = useState(false);

  // Submission & validation state
  const [submitting, setSubmitting] = useState(false);
  const [errorSummary, setErrorSummary] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [staleReloadBanner, setStaleReloadBanner] = useState<string | null>(null);
  const errorBannerRef = useRef<HTMLDivElement>(null);

  // Start the session at upload so reading the form does not consume its lifetime.
  const ensureAttempt = async (pId: string, pVerId: string) => {
    if (attempt) return attempt;
    const res = await fetch("/api/v1/attempts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ postingId: pId, postingVersionId: pVerId }),
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json?.error?.message || "Unable to initialise submission session.");
    }
    const next = {
      attemptId: json.attemptId as string,
      attemptToken: json.attemptToken as string,
      attemptRef: json.attemptRef as string,
    };
    setAttempt(next);
    return next;
  };

  const restartUpload = () => {
    setAttempt(null);
    setUploadedDoc(null);
    setStep(2);
    setErrorSummary("Your upload session expired. Your answers are still here. Please attach your PDF again.");
  };

  const handleFileChange = async (file: File | null) => {
    if (!file || uploading) return;
    setUploadError(null);
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setUploadError("Choose a PDF file for your CV.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setUploadError("File exceeds the 5 MB limit. Please upload a smaller PDF.");
      return;
    }

    setUploading(true);
    try {
      const att = await ensureAttempt(posting.id, posting.postingVersionId);
      const fd = new FormData();
      fd.append("file", file);

      const res = await fetch(`/api/v1/attempts/${att.attemptId}/upload`, {
        method: "POST",
        headers: { "x-attempt-token": att.attemptToken },
        body: fd,
      });
      const json = await res.json();
      if (json?.error?.code === "INVALID_ATTEMPT") return restartUpload();
      if (!res.ok) {
        setUploadError(json?.error?.message || "Upload failed. Check that your file is a valid PDF.");
        return;
      }
      setErrorSummary(null);
      setUploadedDoc({
        documentId: json.documentId,
        filename: json.filename,
        sizeBytes: json.sizeBytes,
      });
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy.documentId;
        return copy;
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Network error while uploading CV.");
    } finally {
      setUploading(false);
    }
  };

  const validateStep1 = (): boolean => {
    const errs: Record<string, string> = {};
    if (fullName.trim().length < 2) errs.fullName = "Enter your full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errs.email = "Enter a valid email address.";
    if (phone.replace(/\D/g, "").length < 7) errs.phone = "Enter a valid phone number including country code if outside Nigeria.";
    if (city.trim().length < 2) errs.city = "Enter your current city.";
    if (country.trim().length < 2) errs.country = "Enter your current country.";
    if (!startDate.trim()) errs.startDate = "Indicate your earliest availability.";
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      setErrorSummary("Please fix the highlighted fields before continuing.");
      setTimeout(() => errorBannerRef.current?.focus(), 20);
      return false;
    }
    setErrorSummary(null);
    return true;
  };

  const validateStep2 = (): boolean => {
    const errs: Record<string, string> = {};
    if (!uploadedDoc) errs.documentId = "Please upload your CV (PDF, up to 5 MB).";
    if (shortNote.trim().length < 20) {
      errs.shortNote = "Please write at least 20 characters describing relevant experience and outcomes.";
    }
    for (const q of posting.questions) {
      const val = answers[q.id];
      const empty =
        val === undefined ||
        val === null ||
        (typeof val === "string" && val.trim() === "") ||
        (Array.isArray(val) && val.length === 0);
      if (q.required && empty) {
        errs[`answers.${q.id}`] = "This question requires an answer.";
      }
    }
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      setErrorSummary("Please upload your CV and complete all required questions.");
      setTimeout(() => errorBannerRef.current?.focus(), 20);
      return false;
    }
    setErrorSummary(null);
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || uploading) return;
    if (step === 1) {
      if (validateStep1()) setStep(2);
      return;
    }
    if (step === 2) {
      if (validateStep2()) setStep(3);
      return;
    }
    const errs: Record<string, string> = {};
    if (!noticeAcknowledged) errs.noticeAcknowledged = "Please acknowledge the recruitment privacy notice.";
    if (isInterest && !provisionalAcknowledged) {
      errs.provisionalAcknowledged = "Please confirm you understand this proposed POS role is subject to funding.";
    }
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setErrorSummary("Please confirm the required acknowledgements before submitting.");
      setTimeout(() => errorBannerRef.current?.focus(), 20);
      return;
    }

    setSubmitting(true);
    setErrorSummary(null);

    try {
      const att = await ensureAttempt(posting.id, posting.postingVersionId);
      const endpoint = isInterest ? "/api/v1/interests" : "/api/v1/applications";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postingId: posting.id,
          postingVersionId: posting.postingVersionId,
          attemptId: att.attemptId,
          attemptToken: att.attemptToken,
          idempotencyKey,
          documentId: uploadedDoc?.documentId ?? null,
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          city: city.trim(),
          country: country.trim(),
          availability: {
            startDate: startDate.trim(),
            canWorkOnSiteEnugu,
            canTravelOrShift,
            relocationNote: relocationNote.trim() || undefined,
          },
          shortNote: shortNote.trim(),
          coverLetter: coverLetter.trim() || undefined,
          links: {
            linkedin: linkedin.trim() || undefined,
            github: github.trim() || undefined,
            portfolio: portfolio.trim() || undefined,
          },
          answers,
          referees:
            refName.trim() && refEmail.trim()
              ? [
                  {
                    name: refName.trim(),
                    relationship: refRel.trim() || "Professional referee",
                    email: refEmail.trim(),
                    permissionGranted: refPermission,
                  },
                ]
              : undefined,
          noticeVersion,
          noticeAcknowledged,
          provisionalAcknowledged,
          aiOptOut,
          futureContactConsent,
          sourceAttribution: {
            utmSource: searchParams.get("utm_source") || undefined,
            utmMedium: searchParams.get("utm_medium") || undefined,
            utmCampaign: searchParams.get("utm_campaign") || undefined,
          },
          interestInviteToken: searchParams.get("invite") || undefined,
          website: honeypotWebsite || undefined,
          formStartedAtMs,
        }),
      });

      const json = await res.json();

      if (json?.error?.code === "INVALID_ATTEMPT") return restartUpload();
      if (res.status === 409 && json?.error?.code === "STALE_POSTING_VERSION") {
        // Reload updated questions while preserving typed answers and prompt candidate (A07)
        const freshRes = await fetch(`/api/v1/jobs/${posting.slug}`);
        if (freshRes.ok) {
          const fresh = await freshRes.json();
          setPosting({
            ...posting,
            postingVersionId: fresh.postingVersionId,
            versionNumber: fresh.versionNumber,
            questions: fresh.questions,
          });
          setAttempt(null);
          setUploadedDoc(null);
          setStaleReloadBanner(
            "The screening questions for this role were just updated. Please review Step 2 and re-upload your CV to continue."
          );
          setStep(2);
        }
        setErrorSummary(json.error.message);
        return;
      }

      if (!res.ok) {
        if (json?.error?.fields) setFieldErrors(json.error.fields);
        setErrorSummary(json?.error?.message || "Submission failed. Your inputs have been preserved so you can retry.");
        setTimeout(() => errorBannerRef.current?.focus(), 20);
        return;
      }

      // Store neutral receipt only in sessionStorage (zero PII in URL or localStorage — PRD 6.6)
      try {
        sessionStorage.setItem("qfl_last_receipt", JSON.stringify(json));
      } catch {
        // ignore
      }
      router.push("/received");
    } catch (err) {
      setErrorSummary(
        err instanceof Error
          ? `${err.message} Your form fields and uploaded CV are preserved — try submitting again.`
          : "Network error. Please retry submitting."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="application space-y-6">
      {/* Accessible anti-bot honeypot — must remain empty */}
      <div aria-hidden="true" className="sr-only">
        <label htmlFor="applicant-website-hp">Leave this field empty</label>
        <input
          id="applicant-website-hp"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypotWebsite}
          onChange={(e) => setHoneypotWebsite(e.target.value)}
        />
      </div>
      {/* Header & Time Estimate */}
      <div className="form-intro">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="eyebrow">{posting.department}</span>
          <span className="hidden text-slate-400 sm:inline">/</span>
          <span className="text-slate-600">{posting.location}</span>
          {isInterest && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 font-bold text-amber-900">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              Expression of interest
            </span>
          )}
        </div>
        <h1 className="page-title">
          {isInterest ? `Register interest: ${posting.title}` : `Apply: ${posting.title}`}
        </h1>
        <p className="mt-1.5 text-xs sm:text-sm text-slate-600">
          Have your contact details, a PDF CV (up to 5 MB) and a short note ready.
          {posting.questions.length > 0 && ` You’ll also answer ${posting.questions.length} role-specific question${posting.questions.length === 1 ? "" : "s"}.`} No account required.
        </p>

        {/* 3-Step Indicator */}
        <ol ref={stepsRef} aria-label="Application steps" className="mt-7 grid grid-cols-3 gap-1">
          {[
            { num: 1 as const, label: "01  Your details" },
            { num: 2 as const, label: "02  Experience & CV" },
            { num: 3 as const, label: "03  Review & submit" },
          ].map((s) => (
            <li key={s.num}>
              <button
                type="button"
                onClick={() => {
                  if (s.num < step) setStep(s.num);
                }}
                aria-current={s.num === step ? "step" : undefined}
                disabled={s.num > step}
                className={`w-full min-h-[40px] rounded-lg px-2.5 py-2 text-xs font-semibold text-center transition-colors ${
                  step === s.num
                    ? "bg-[#0b1117] text-white"
                    : s.num < step
                      ? "bg-teal-50 text-teal-900 border border-teal-200 hover:bg-teal-100"
                      : "bg-slate-100 text-slate-500 cursor-not-allowed"
                }`}
              >
                {s.label}
              </button>
            </li>
          ))}
        </ol>
      </div>

      {staleReloadBanner && (
        <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          {staleReloadBanner}
        </div>
      )}

      {errorSummary && (
        <div
          ref={errorBannerRef}
          tabIndex={-1}
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 flex items-start gap-2.5 focus:outline-none focus:ring-2 focus:ring-red-500"
        >
          <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">{errorSummary}</p>
            {Object.keys(fieldErrors).length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-xs space-y-0.5">
                {Object.values(fieldErrors).map((msg, i) => (
                  <li key={i}>{msg}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* STEP 1: YOUR DETAILS */}
      {step === 1 && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
          <h2 className="text-lg font-bold text-slate-900">Your details &amp; Enugu readiness</h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="fullName" className="block text-sm font-semibold text-slate-800">
                Full name <span className="text-red-600">*</span>
              </label>
              <input
                id="fullName"
                name="fullName"
                type="text"
                autoComplete="name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              />
              {fieldErrors.fullName && <p className="mt-1 text-xs text-red-600">{fieldErrors.fullName}</p>}
            </div>

            <div>
              <label htmlFor="email" className="block text-sm font-semibold text-slate-800">
                Email address <span className="text-red-600">*</span>
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              />
              {fieldErrors.email && <p className="mt-1 text-xs text-red-600">{fieldErrors.email}</p>}
            </div>

            <div>
              <label htmlFor="phone" className="block text-sm font-semibold text-slate-800">
                Phone number <span className="text-red-600">*</span>
              </label>
              <input
                id="phone"
                name="phone"
                type="tel"
                autoComplete="tel"
                required
                placeholder="+234 803 000 0000"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              />
              {fieldErrors.phone && <p className="mt-1 text-xs text-red-600">{fieldErrors.phone}</p>}
            </div>

            <div>
              <label htmlFor="city" className="block text-sm font-semibold text-slate-800">
                Current city <span className="text-red-600">*</span>
              </label>
              <input
                id="city"
                name="city"
                type="text"
                required
                placeholder="e.g. Enugu, Lagos, Abuja"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              />
              {fieldErrors.city && <p className="mt-1 text-xs text-red-600">{fieldErrors.city}</p>}
            </div>

            <div>
              <label htmlFor="country" className="block text-sm font-semibold text-slate-800">
                Current country <span className="text-red-600">*</span>
              </label>
              <input
                id="country"
                name="country"
                type="text"
                required
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              />
              {fieldErrors.country && <p className="mt-1 text-xs text-red-600">{fieldErrors.country}</p>}
            </div>

            <div>
              <label htmlFor="startDate" className="block text-sm font-semibold text-slate-800">
                When could you start? <span className="text-red-600">*</span>
              </label>
              <input
                id="startDate"
                name="startDate"
                type="text"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              />
            </div>

            <div>
              <label htmlFor="enuguOnsite" className="block text-sm font-semibold text-slate-800">
                Enugu on-site work readiness <span className="text-red-600">*</span>
              </label>
              <select
                id="enuguOnsite"
                value={canWorkOnSiteEnugu}
                onChange={(e) => setCanWorkOnSiteEnugu(e.target.value as typeof canWorkOnSiteEnugu)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              >
                <option value="yes">Yes — based in Enugu and able to work on-site</option>
                <option value="relocating">Yes — willing to relocate to Enugu</option>
                <option value="uncertain">Uncertain — would like to discuss with recruiter</option>
                <option value="no">No — cannot work on-site in Enugu</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="travelShift" className="block text-sm font-semibold text-slate-800">
                Work pattern readiness ({posting.workPattern})
              </label>
              <select
                id="travelShift"
                value={canTravelOrShift}
                onChange={(e) => setCanTravelOrShift(e.target.value as typeof canTravelOrShift)}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              >
                <option value="yes">Yes — able to meet stated shift or travel requirements</option>
                <option value="uncertain">Uncertain — would like recruiter clarification</option>
                <option value="no">No</option>
              </select>
            </div>

            {canWorkOnSiteEnugu === "relocating" && (
              <div className="sm:col-span-2">
                <label htmlFor="relocNote" className="block text-sm font-semibold text-slate-800">
                  Relocation timing note (optional)
                </label>
                <input
                  id="relocNote"
                  type="text"
                  placeholder="e.g. Able to relocate to Enugu within 4 weeks of offer"
                  value={relocationNote}
                  onChange={(e) => setRelocationNote(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
            )}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={() => {
                if (validateStep1()) setStep(2);
              }}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-lg bg-orange-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            >
              Continue to Experience &amp; CV
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 2: EXPERIENCE, CV & SCREENING QUESTIONS */}
      {step === 2 && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
          <h2 className="text-lg font-bold text-slate-900">Experience, CV &amp; role questions</h2>

          {/* CV Upload */}
          <div>
            <label htmlFor="cv-upload" className="block text-sm font-semibold text-slate-800">
              CV / Resume (PDF, max 5 MB) <span className="text-red-600">*</span>
            </label>
            <p className="mt-0.5 text-xs text-slate-500">
              Uploaded directly to private encrypted storage and scanned before review. Do not include ID numbers or bank details.
            </p>

            {uploadedDoc ? (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex items-center gap-3 min-w-0">
                  <FileText className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{uploadedDoc.filename}</p>
                    <p className="text-xs text-emerald-800 tabular-nums">
                      {(uploadedDoc.sizeBytes / 1024).toFixed(1)} KB · Uploaded privately
                    </p>
                  </div>
                </div>
                <label className="min-h-[38px] cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  {uploading ? "Replacing…" : "Replace CV"}
                  <input
                    disabled={uploading}
                    id="cv-upload"
                    type="file"
                    accept=".pdf,application/pdf"
                    className="sr-only"
                    onChange={e => { void handleFileChange(e.target.files?.[0] ?? null); e.target.value = ""; }}
                  />
                </label>
              </div>
            ) : (
              <label className="mt-2.5 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 px-4 py-7 text-center cursor-pointer hover:border-orange-400 hover:bg-orange-50/30 transition-colors">
                <UploadCloud className="h-7 w-7 text-slate-400" aria-hidden="true" />
                <span className="mt-2 text-sm font-semibold text-slate-800">
                  {uploading ? "Uploading and validating file…" : "Tap or click to upload PDF"}
                </span>
                <span className="mt-1 text-xs text-slate-500">Maximum 5 MB · Validated on server</span>
                <input
                  id="cv-upload"
                  type="file"
                  accept=".pdf,application/pdf"
                  className="sr-only"
                  disabled={uploading}
                  onChange={e => { void handleFileChange(e.target.files?.[0] ?? null); e.target.value = ""; }}
                />
              </label>
            )}
            {(uploadError || fieldErrors.documentId) && (
              <p className="mt-1.5 text-xs font-medium text-red-600">{uploadError || fieldErrors.documentId}</p>
            )}
          </div>

          {/* Short Note */}
          <div>
            <label htmlFor="shortNote" className="block text-sm font-semibold text-slate-800">
              Short note: relevant experience, a concrete result &amp; how you would contribute{" "}
              <span className="text-red-600">*</span>
            </label>
            <textarea
              id="shortNote"
              rows={4}
              required
              maxLength={4000}
              value={shortNote}
              onChange={(e) => setShortNote(e.target.value)}
              placeholder="Summarise your relevant scope, one verifiable outcome and how you could contribute at QFL in Enugu..."
              className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
            {fieldErrors.shortNote && <p className="mt-1 text-xs text-red-600">{fieldErrors.shortNote}</p>}
          </div>

          {/* Versioned Role-Specific Screening Questions */}
          {posting.questions.map((q, idx) => (
            <div key={q.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <label htmlFor={`q-${q.id}`} className="block text-sm font-semibold text-slate-900">
                Question {idx + 1}: {q.prompt} {q.required && <span className="text-red-600">*</span>}
              </label>
              {q.helpText && <p className="mt-1 text-xs text-slate-600">{q.helpText}</p>}

              {q.type === "long_text" || q.type === "short_text" ? (
                <textarea
                  id={`q-${q.id}`}
                  rows={q.type === "long_text" ? 4 : 2}
                  maxLength={q.maxLength || 2500}
                  value={String(answers[q.id] ?? "")}
                  onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                  className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                />
              ) : q.type === "numeric" ? (
                <input
                  id={`q-${q.id}`}
                  type="number"
                  min={q.minVal ?? undefined}
                  max={q.maxVal ?? undefined}
                  value={String(answers[q.id] ?? "")}
                  onChange={(e) => setAnswers({ ...answers, [q.id]: Number(e.target.value) })}
                  className="mt-2 min-h-[44px] w-44 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                />
              ) : q.type === "single_choice" && q.options ? (
                <select
                  id={`q-${q.id}`}
                  value={String(answers[q.id] ?? "")}
                  onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                  className="mt-2 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value="">Select an option</option>
                  {q.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : q.type === "multi_choice" && q.options ? (
                <div className="mt-2 space-y-2">
                  {q.options.map((opt) => {
                    const selected = Array.isArray(answers[q.id]) ? (answers[q.id] as string[]) : [];
                    const checked = selected.includes(opt);
                    return (
                      <label key={opt} className="flex items-center gap-2 text-sm text-slate-800">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...selected, opt]
                              : selected.filter((item) => item !== opt);
                            setAnswers({ ...answers, [q.id]: next });
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-orange-600"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <input
                  id={`q-${q.id}`}
                  type="text"
                  value={String(answers[q.id] ?? "")}
                  onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                  className="mt-2 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                />
              )}

              {fieldErrors[`answers.${q.id}`] && (
                <p className="mt-1 text-xs text-red-600">{fieldErrors[`answers.${q.id}`]}</p>
              )}
            </div>
          ))}

          {/* Optional Supporting Links, Cover Letter & Referee */}
          <details className="rounded-xl border border-slate-200 p-4">
            <summary className="cursor-pointer text-sm font-semibold text-slate-800">
              Optional: professional links, cover letter &amp; referee
            </summary>
            <div className="mt-4 space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="linkedin" className="block text-xs font-semibold text-slate-700">
                    LinkedIn URL
                  </label>
                  <input
                    id="linkedin"
                    type="url"
                    placeholder="https://linkedin.com/in/..."
                    value={linkedin}
                    onChange={(e) => setLinkedin(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="github" className="block text-xs font-semibold text-slate-700">
                    GitHub URL
                  </label>
                  <input
                    id="github"
                    type="url"
                    placeholder="https://github.com/..."
                    value={github}
                    onChange={(e) => setGithub(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="portfolio" className="block text-xs font-semibold text-slate-700">
                    Portfolio / project URL
                  </label>
                  <input
                    id="portfolio"
                    type="url"
                    placeholder="https://..."
                    value={portfolio}
                    onChange={(e) => setPortfolio(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="coverLetter" className="block text-xs font-semibold text-slate-700">
                  Additional cover note (optional; anonymised commercial examples welcome)
                </label>
                <textarea
                  id="coverLetter"
                  rows={3}
                  value={coverLetter}
                  onChange={(e) => setCoverLetter(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
                />
              </div>

              <div className="border-t border-slate-100 pt-4">
                <p className="text-xs font-semibold text-slate-800">
                  Optional professional referee (we never contact referees without your permission and a recruiter&apos;s explicit request)
                </p>
                <div className="mt-2 grid gap-3 sm:grid-cols-3">
                  <input
                    type="text"
                    aria-label="Referee name"
                    placeholder="Referee full name"
                    value={refName}
                    onChange={(e) => setRefName(e.target.value)}
                    className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
                  />
                  <input
                    type="text"
                    aria-label="Referee relationship"
                    placeholder="Relationship (e.g. Former Manager)"
                    value={refRel}
                    onChange={(e) => setRefRel(e.target.value)}
                    className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
                  />
                  <input
                    type="email"
                    aria-label="Referee work email"
                    placeholder="Work email"
                    value={refEmail}
                    onChange={(e) => setRefEmail(e.target.value)}
                    className="min-h-[40px] rounded-lg border border-slate-300 px-3 text-sm"
                  />
                </div>
                {refName.trim() && refEmail.trim() && (
                  <label className="mt-2 flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={refPermission}
                      onChange={(e) => setRefPermission(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    I permit QFL to contact this referee if I progress to late-stage review.
                  </label>
                )}
              </div>
            </div>
          </details>

          <div className="flex flex-wrap justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => {
                if (validateStep2()) setStep(3);
              }}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-lg bg-orange-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-orange-700"
            >
              Review &amp; submit
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 3: REVIEW & SUBMIT */}
      {step === 3 && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900">Review your submission</h2>
            <button
              type="button"
              onClick={() => setStep(1)}
              className="text-xs font-semibold text-orange-700 hover:underline"
            >
              Edit details
            </button>
          </div>

          <dl className="grid gap-3 sm:grid-cols-2 rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm">
            <div>
              <dt className="text-xs text-slate-500">Name</dt>
              <dd className="font-semibold text-slate-900">{fullName}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Email &amp; phone</dt>
              <dd className="font-semibold text-slate-900">
                {email} · {phone}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Location &amp; Enugu readiness</dt>
              <dd className="font-medium text-slate-800">
                {city}, {country} · On-site: {canWorkOnSiteEnugu}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Attached CV</dt>
              <dd className="font-medium text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                {uploadedDoc?.filename}
              </dd>
            </div>
          </dl>

          {/* Privacy & Processing Choices (PRD 6.4) */}
          <div className="space-y-3 rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Privacy notice &amp; processing preferences
            </p>

            {isInterest && (
              <label className="flex items-start gap-3 rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-950">
                <input
                  type="checkbox"
                  checked={provisionalAcknowledged}
                  onChange={(e) => setProvisionalAcknowledged(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-amber-400"
                />
                <span>
                  <strong>I understand this is an expression of interest</strong> for a proposed Point-of-Sale role whose funding, timeline and package remain subject to confirmation. <span className="text-red-600">*</span>
                </span>
              </label>
            )}

            <label className="flex items-start gap-3 text-sm text-slate-800">
              <input
                type="checkbox"
                checked={noticeAcknowledged}
                onChange={(e) => setNoticeAcknowledged(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300"
              />
              <span>
                I have read and acknowledge the{" "}
                <Link href="/privacy" target="_blank" className="font-semibold text-teal-800 underline">
                  QFL Recruitment Privacy Notice ({noticeVersion})
                </Link>
                , including how QFL stores CVs privately and handles recruitment records under NDPA 2023.{" "}
                <span className="text-red-600">*</span>
              </span>
            </label>

            {!isInterest && (
              <label className="flex items-start gap-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={aiOptOut}
                  onChange={(e) => setAiOptOut(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300"
                />
                <span>
                  <strong>Opt out of AI-assisted screening (optional):</strong> Route my application directly to human-only recruiter review without automated parsing or scoring. Selecting this carries no penalty.
                </span>
              </label>
            )}

            <label className="flex items-start gap-3 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={futureContactConsent}
                onChange={(e) => setFutureContactConsent(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300"
              />
              <span>
                (Optional) QFL may contact me about closely matching future openings during the retention period.
              </span>
            </label>
          </div>

          <div className="flex flex-wrap justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Experience
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-lg bg-orange-600 px-7 py-3 text-sm font-semibold text-white shadow-sm hover:bg-orange-700 disabled:opacity-60 disabled:cursor-not-allowed transition-all"
            >
              {submitting
                ? "Submitting…"
                : isInterest
                  ? "Register interest"
                  : "Submit application"}
            </button>
          </div>
        </section>
      )}
    </form>
  );
}
