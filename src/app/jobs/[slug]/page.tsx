import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  MapPin,
  Briefcase,
  UserCheck,
  Clock,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Lock,
  Building2,
} from "lucide-react";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { ShareRoleButtons } from "@/components/ShareRoleButtons";
import {
  getPostingForStaffPreview,
  getPublicPostingBySlug,
} from "@/services/jobs-service";
import { getServerStaffSession } from "@/lib/auth";
import { formatWatDateTime, getAppOrigin, getEmailReplyTo } from "@/lib/env";
import { safeJsonLdStringify, sanitizeInternalReturnPath } from "@/lib/security/url-safety";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_ABOUT_QFL =
  "Quantum Forge Labs is building an electronics manufacturing operation in Enugu, Nigeria. Its portfolio covers LED lighting and telecom equipment, with point-of-sale devices in development. The plant is designed to connect product engineering, surface-mount technology (SMT) and assembly with local service and support.";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const posting = await getPublicPostingBySlug(slug);
  if (!posting) {
    return {
      title: "Role preview or unavailable",
      robots: { index: false, follow: false },
    };
  }
  const suffix = posting.intakeType === "interest" ? " (Expression of Interest)" : "";
  const pageTitle = `${posting.content.title}${suffix}`;
  const description = posting.content.overview.slice(0, 180);
  const canonical = `${getAppOrigin()}/jobs/${posting.slug}`;
  return {
    title: pageTitle,
    description,
    alternates: { canonical },
    openGraph: {
      title: `${pageTitle} — Quantum Forge Labs`,
      description,
      url: canonical,
      siteName: "Quantum Forge Labs Careers",
      type: "website",
      locale: "en_NG",
    },
    twitter: {
      card: "summary_large_image",
      title: `${pageTitle} — Quantum Forge Labs`,
      description,
    },
    robots:
      posting.status === "open" && posting.intakeType === "application"
        ? { index: true, follow: true }
        : { index: false, follow: false },
  };
}

export default async function JobDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const returnTo = sanitizeInternalReturnPath(
    typeof sp.returnTo === "string" ? sp.returnTo : null,
    ["/jobs"],
    "/jobs"
  );
  const wantsPreview = sp.preview === "1" || sp.preview === "true";
  const revisionId = typeof sp.revisionId === "string" ? sp.revisionId : null;

  let isPreview = false;
  let rawState: string | null = null;
  let posting = wantsPreview ? null : await getPublicPostingBySlug(slug);

  if (wantsPreview) {
    const session = await getServerStaffSession();
    if (session) {
      const previewData = await getPostingForStaffPreview(slug, session, revisionId);
      if (previewData) {
        posting = previewData;
        isPreview = true;
        rawState = previewData.rawState;
      }
    }
    if (!posting) {
      posting = await getPublicPostingBySlug(slug);
    }
  }

  if (!posting) {
    notFound();
  }

  const c = posting.content;
  const aboutText = c.aboutQfl || DEFAULT_ABOUT_QFL;
  const isInterest = posting.intakeType === "interest";
  const isOpen = posting.status === "open" && (!isPreview || rawState === "open");
  const canClickApply = isOpen && !isPreview;
  const canonicalUrl = `${getAppOrigin()}/jobs/${posting.slug}`;
  const supportEmail = getEmailReplyTo();
  const actionHref = isInterest ? `/jobs/${posting.slug}/interest` : `/jobs/${posting.slug}/apply`;
  const actionLabel = isInterest ? "Register interest" : "Apply for this role";

  const closesDate = posting.closesAt ? new Date(posting.closesAt) : null;
  const daysRemaining =
    closesDate && !Number.isNaN(closesDate.getTime())
      ? Math.ceil((closesDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      : null;

  // PRD 6.2 & A03/A09: Add JobPosting JSON-LD ONLY to live open employment postings
  const jobPostingJsonLd =
    !isPreview && isOpen && !isInterest
      ? {
        "@context": "https://schema.org/",
        "@type": "JobPosting",
        title: c.title,
        description: [
          aboutText,
          c.overview,
          ...c.responsibilities.flatMap((r) => [r.section, ...r.items]),
          ...c.requiredQualifications,
        ].join("\n"),
        datePosted: posting.publishedAt || new Date().toISOString(),
        ...(posting.closesAt ? { validThrough: posting.closesAt } : {}),
        employmentType: c.classification === "expatriate" ? "CONTRACTOR" : "FULL_TIME",
        hiringOrganization: {
          "@type": "Organization",
          name: "Quantum Forge Labs",
          sameAs: getAppOrigin(),
        },
        jobLocation: {
          "@type": "Place",
          address: {
            "@type": "PostalAddress",
            addressLocality: "Enugu",
            addressRegion: "Enugu State",
            addressCountry: "NG",
          },
        },
        ...(c.compensationDisplay.min && c.compensationDisplay.max
          ? {
            baseSalary: {
              "@type": "MonetaryAmount",
              currency: c.compensationDisplay.currency,
              value: {
                "@type": "QuantitativeValue",
                minValue: c.compensationDisplay.min,
                maxValue: c.compensationDisplay.max,
                unitText: c.compensationDisplay.period === "monthly" ? "MONTH" : "YEAR",
              },
            },
          }
          : {}),
      }
      : null;

  return (
    <div className="min-h-screen flex flex-col bg-white text-slate-900">
      {/* Authenticated Staff Preview Mode Banner */}
      {isPreview && (
        <div className="sticky top-0 z-50 border-b-2 border-[#ff651f] bg-[#0b1117] text-white">
          <div className="wrap py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded bg-[#ff651f] px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-black">
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                Preview Mode
              </span>
              <span className="font-mono uppercase tracking-wider text-slate-300">
                Status: <strong className="text-white">{rawState || posting.status}</strong> · v{posting.versionNumber}
              </span>
              <span className="text-slate-400 hidden sm:inline">
                Only visible to authenticated QFL staff · Not live to public candidates until published.
              </span>
            </div>
            <Link
              href="/pro-admin/jobs"
              className="inline-flex items-center gap-1 rounded-md border border-white/25 bg-white/10 px-3 py-1 font-semibold text-white hover:bg-white/20"
            >
              ← Back to Jobs Editor
            </Link>
          </div>
        </div>
      )}

      <PublicHeader active="jobs" />

      {jobPostingJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLdStringify(jobPostingJsonLd) }}
        />
      )}

      <main id="main-content" className="role-detail flex-1 pb-32 lg:pb-24">
        {/* High-impact Editorial Hero Band */}
        <section className="border-b border-slate-200 bg-gradient-to-b from-slate-50/90 to-white">
          <div className="wrap pt-6 pb-10">
            <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
              <Link
                href={returnTo}
                className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-950 transition-colors"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back to {isInterest ? "expressions of interest" : "open roles"}
              </Link>
              <ShareRoleButtons url={canonicalUrl} title={c.title} />
            </div>

            {/* Status banners for Closed / Paused / Proposed POS */}
            {!isPreview && posting.status === "closed" && (
              <div className="mb-8 rounded-xl border border-slate-300 bg-slate-100 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="h-5 w-5 text-slate-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Applications have closed</h2>
                    <p className="mt-1 text-sm text-slate-700">
                      This posting is no longer accepting submissions. Explore other active opportunities at Quantum Forge Labs.
                    </p>
                  </div>
                </div>
                <Link
                  href="/jobs"
                  className="shrink-0 min-h-[44px] inline-flex items-center justify-center rounded-lg bg-[#0b1117] px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  View current roles
                </Link>
              </div>
            )}

            {!isPreview && posting.status === "paused" && (
              <div className="mb-8 rounded-xl border border-amber-300 bg-amber-50 p-5">
                <h2 className="text-base font-bold text-amber-950">Intake temporarily paused</h2>
                <p className="mt-1 text-sm text-amber-900">
                  QFL has paused new submissions for this posting while reviewing current applications. Please check back later or browse other roles.
                </p>
              </div>
            )}

            {isInterest && (
              <div className="mb-8 rounded-xl border border-amber-300 bg-amber-50 p-5">
                <div className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-amber-900">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  Proposed Role · Expression of Interest
                </div>
                <p className="mt-1.5 text-sm text-amber-950 leading-relaxed">
                  This proposed Point-of-Sale role is subject to funding, timing and final package approval. Registering your interest does not constitute an application for an open vacancy; if funding is confirmed, QFL may invite you to review final terms and apply.
                </p>
              </div>
            )}

            {/* Eyebrow Badges */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-widest text-[#d94d0c]">
                <span className="h-0.5 w-6 bg-[#ff651f]" aria-hidden="true" />
                {c.department}
              </span>
              <span className="text-slate-300">/</span>
              <span className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-600">
                {c.productLine}
              </span>
              {c.classification === "expatriate" && (
                <span className="ml-1 rounded-full bg-indigo-50 px-3 py-0.5 text-xs font-bold text-indigo-800 border border-indigo-200">
                  Expatriate leadership assignment
                </span>
              )}
              {isInterest && (
                <span className="ml-1 rounded-full bg-amber-100 px-3 py-0.5 text-xs font-bold text-amber-950">
                  Expression of interest
                </span>
              )}
              {daysRemaining !== null && daysRemaining > 0 && daysRemaining <= 7 && (
                <span className="ml-1 rounded-full bg-orange-100 px-3 py-0.5 text-xs font-bold text-orange-900">
                  Closes in {daysRemaining} day{daysRemaining === 1 ? "" : "s"}
                </span>
              )}
            </div>

            {/* Title + Primary Action */}
            <div className="mt-4 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-3xl">
                <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-extrabold tracking-tight text-[#0b1117] leading-[1.12]">
                  {c.title}
                </h1>
                <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm font-medium text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-4 w-4 text-[#ff651f]" aria-hidden="true" />
                    {c.location}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Briefcase className="h-4 w-4 text-slate-400" aria-hidden="true" />
                    {c.engagement}
                  </span>
                  {posting.closesAt && (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Clock className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      Closes {formatWatDateTime(posting.closesAt)}
                    </span>
                  )}
                </p>
              </div>

              {(canClickApply || isPreview) && (
                <div className="hidden lg:block shrink-0">
                  {canClickApply ? (
                    <Link
                      href={actionHref}
                      className="min-h-[50px] inline-flex items-center gap-2 rounded-lg bg-[#ff651f] px-7 py-3 text-sm font-bold text-black shadow-sm hover:bg-orange-400 active:scale-[0.98] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                    >
                      {actionLabel}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  ) : (
                    <span className="min-h-[50px] inline-flex items-center gap-2 rounded-lg bg-slate-200 px-6 py-3 text-sm font-bold text-slate-600 cursor-not-allowed">
                      {actionLabel} (Preview)
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Key Facts Bar */}
            <dl className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 border-t border-slate-200 pt-6 text-sm">
              <div className="rounded-lg bg-slate-50/80 border border-slate-200/70 px-4 py-3">
                <dt className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <MapPin className="h-3.5 w-3.5 text-[#ff651f]" aria-hidden="true" />
                  Location
                </dt>
                <dd className="mt-1 font-semibold text-slate-900">{c.location}</dd>
              </div>
              <div className="rounded-lg bg-slate-50/80 border border-slate-200/70 px-4 py-3">
                <dt className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <UserCheck className="h-3.5 w-3.5 text-[#ff651f]" aria-hidden="true" />
                  Reports to
                </dt>
                <dd className="mt-1 font-semibold text-slate-900">{c.reportsTo}</dd>
              </div>
              <div className="rounded-lg bg-slate-50/80 border border-slate-200/70 px-4 py-3">
                <dt className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <Briefcase className="h-3.5 w-3.5 text-[#ff651f]" aria-hidden="true" />
                  Work Pattern
                </dt>
                <dd className="mt-1 font-semibold text-slate-900">{c.workPattern}</dd>
              </div>
              <div className="rounded-lg bg-slate-50/80 border border-slate-200/70 px-4 py-3">
                <dt className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <Clock className="h-3.5 w-3.5 text-[#ff651f]" aria-hidden="true" />
                  Application Deadline
                </dt>
                <dd className="mt-1 font-semibold text-slate-900 tabular-nums">
                  {posting.closesAt ? formatWatDateTime(posting.closesAt) : "Open until filled"}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Main Editorial Content + Sticky Right Rail */}
        <div className="wrap pt-10">
          <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_350px] items-start">
            {/* Editorial Article Column */}
            <article className="space-y-10 min-w-0">
              {/* About Quantum Forge Labs */}
              <section className="space-y-3">
                <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-widest text-slate-500">
                  <Building2 className="h-3.5 w-3.5 text-[#ff651f]" aria-hidden="true" />
                  About Quantum Forge Labs
                </p>
                <p className="text-[16px] text-slate-700 leading-[1.75]">{aboutText}</p>
              </section>

              {/* Overview */}
              <section className="space-y-3 border-t border-slate-100 pt-8">
                <h2 className="text-2xl font-extrabold tracking-tight text-[#0b1117]">
                  Overview
                </h2>
                <p className="text-[16px] text-slate-700 leading-[1.75]">{c.overview}</p>
              </section>

              {/* What You'll Do — Key Responsibilities */}
              <section className="space-y-6 border-t border-slate-100 pt-8">
                <div>
                  <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-[#d94d0c]">
                    What You&apos;ll Do
                  </p>
                  <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-[#0b1117]">
                    Key Responsibilities
                  </h2>
                </div>

                <div className="space-y-6">
                  {c.responsibilities.map((sec, idx) => (
                    <div key={idx} className="space-y-2.5">
                      <h3 className="text-[15px] font-bold text-[#0b1117] flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#ff651f]">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        {sec.section}
                      </h3>
                      <ul className="space-y-2.5 pl-6 text-[15px] text-slate-700 leading-[1.7] list-disc marker:text-[#ff651f]">
                        {sec.items.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>

                {c.decisionAuthority && (
                  <div className="rounded-xl border-l-4 border-[#0b1117] bg-slate-50 p-5">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-slate-600">
                      Decision Authority
                    </p>
                    <p className="mt-1.5 text-sm text-slate-800 leading-relaxed">
                      {c.decisionAuthority}
                    </p>
                  </div>
                )}
              </section>

              {/* Required & Preferred Qualifications */}
              <section className="space-y-6 border-t border-slate-100 pt-8">
                <div>
                  <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-[#d94d0c]">
                    Candidate Profile
                  </p>
                  <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-[#0b1117]">
                    Qualifications &amp; Experience
                  </h2>
                </div>

                <div className="space-y-3">
                  <h3 className="text-base font-bold text-[#0b1117]">Required Qualifications</h3>
                  <ul className="space-y-2.5 pl-5 text-[15px] text-slate-700 leading-[1.7] list-disc marker:text-[#ff651f]">
                    {c.requiredQualifications.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                </div>

                {c.preferredExperience.length > 0 && (
                  <div className="space-y-3 pt-2">
                    <h3 className="text-base font-bold text-[#0b1117]">Preferred Qualifications</h3>
                    <ul className="space-y-2.5 pl-5 text-[15px] text-slate-700 leading-[1.7] list-disc marker:text-slate-400">
                      {c.preferredExperience.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {c.evidencePrompt && (
                  <div className="rounded-xl border border-orange-200 bg-orange-50/70 p-5">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-orange-900">
                      Evidence Requested in Your Submission
                    </p>
                    <p className="mt-1.5 text-sm text-slate-800 leading-relaxed">
                      {c.evidencePrompt}
                    </p>
                  </div>
                )}
              </section>

              {/* How Performance Is Measured */}
              {c.performanceMeasures.length > 0 && (
                <section className="space-y-4 border-t border-slate-100 pt-8">
                  <div>
                    <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-[#d94d0c]">
                      Accountability &amp; Outcomes
                    </p>
                    <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-[#0b1117]">
                      How Performance Is Measured
                    </h2>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-slate-200 divide-y divide-slate-200">
                    {c.performanceMeasures.map((m, i) => (
                      <div
                        key={i}
                        className="grid sm:grid-cols-[200px_1fr] gap-2 sm:gap-6 bg-white p-4 hover:bg-slate-50/70 transition-colors"
                      >
                        <dt className="text-sm font-bold text-[#0b1117]">{m.metric}</dt>
                        <dd className="text-sm text-slate-700 leading-relaxed">{m.description}</dd>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Why Join Quantum Forge Labs */}
              {c.whyJoinQfl && (
                <section className="rounded-2xl bg-[#0b1117] p-7 text-white relative overflow-hidden">
                  <div className="h-1 w-14 bg-[#ff651f] mb-4" aria-hidden="true" />
                  <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-[#ff651f]">
                    Why Join Quantum Forge Labs
                  </p>
                  <p className="mt-2.5 text-lg font-medium text-slate-100 leading-relaxed">
                    {c.whyJoinQfl}
                  </p>
                </section>
              )}

              {/* Protecting Yourself from Recruitment Scams (Anduril-inspired QFL Safety Notice) */}
              <section className="space-y-3 border-t border-slate-200 pt-8">
                <h2 className="text-lg font-extrabold text-[#0b1117] flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-[#ff651f]" aria-hidden="true" />
                  Protecting Yourself from Recruitment Scams
                </h2>
                <p className="text-sm text-slate-700 leading-relaxed">
                  Quantum Forge Labs is committed to maintaining the integrity of our hiring process and the safety of every applicant. Please keep the following critical points in mind:
                </p>
                <ul className="space-y-2.5 pl-5 text-sm text-slate-700 leading-relaxed list-disc marker:text-slate-400">
                  <li>
                    <strong className="text-slate-900">No Financial Requests:</strong> Quantum Forge Labs will never ask for application fees, training deposits, equipment payments, bank PINs, or BVN details at any stage of recruitment. Our legitimate hiring process is completely free for candidates.
                  </li>
                  <li>
                    <strong className="text-slate-900">Verify Official Communications:</strong> Authentic emails from our recruitment team come only from official <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">@wicrypt.com</code> addresses, and all applications are submitted through this official portal.
                  </li>
                  <li>
                    <strong className="text-slate-900">Report Suspected Fraud:</strong> If you receive unsolicited job offers or suspicious outreach claiming to represent Quantum Forge Labs, report it immediately to{" "}
                    <a
                      href={`mailto:${supportEmail}`}
                      className="font-semibold text-[#d94d0c] underline underline-offset-2 hover:text-orange-700"
                    >
                      {supportEmail}
                    </a>
                    .
                  </li>
                </ul>
              </section>

              {/* Data Privacy (NDPA 2023) */}
              <section className="space-y-2 border-t border-slate-200 pt-6">
                <h2 className="text-base font-bold text-[#0b1117] flex items-center gap-2">
                  <Lock className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  Data Privacy (NDPA 2023)
                </h2>
                <p className="text-sm text-slate-700 leading-relaxed">
                  Your application data and CV are processed strictly for recruitment evaluation in compliance with the Nigeria Data Protection Act (NDPA 2023). View our full{" "}
                  <Link
                    href="/privacy"
                    className="font-semibold text-[#d94d0c] underline underline-offset-2 hover:text-orange-700"
                  >
                    Candidate Data Privacy Notice
                  </Link>
                  .
                </p>
              </section>
            </article>

            {/* Sticky Right Rail */}
            <aside className="space-y-5 lg:sticky lg:top-20">
              {/* Primary Action Card */}
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
                <div>
                  <p className="font-mono text-[11px] font-bold uppercase tracking-widest text-slate-500">
                    {c.compensationDisplay.provisional
                      ? "Provisional Base Compensation"
                      : "Approved Base Compensation"}
                  </p>
                  <p className="mt-1.5 text-lg font-extrabold text-[#0b1117] tabular-nums leading-snug">
                    {c.compensationDisplay.summaryText}
                  </p>
                </div>

                {c.compensationDisplay.variableCompNotes.length > 0 && (
                  <ul className="space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-700 leading-relaxed">
                    {c.compensationDisplay.variableCompNotes.map((note, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#ff651f] shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{note}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {canClickApply && (
                  <Link
                    href={actionHref}
                    className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#ff651f] px-5 py-3 text-sm font-bold text-black hover:bg-orange-400 active:scale-[0.98] transition-all"
                  >
                    {actionLabel}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                )}

                {isPreview && (
                  <div className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-xs font-medium text-orange-950">
                    Preview mode active — candidate submission button will go live once this listing is published.
                  </div>
                )}

                <p className="text-xs text-slate-600 leading-relaxed">
                  Takes under 5 minutes. Attach a PDF CV (up to 5 MB), add a brief note, and answer {posting.questions.length} role-specific question{posting.questions.length === 1 ? "" : "s"}. No account required.
                </p>

                {c.approvedTimeline && !isInterest && (
                  <p className="border-t border-slate-100 pt-3 text-xs text-slate-500">
                    {c.approvedTimeline}
                  </p>
                )}
              </div>

              {/* Enugu On-site & Relocation */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-2.5">
                <h2 className="text-sm font-bold text-[#0b1117] flex items-center gap-1.5">
                  <ShieldAlert className="h-4 w-4 text-[#ff651f]" aria-hidden="true" />
                  Enugu On-Site &amp; Relocation
                </h2>
                <p className="text-xs text-slate-700 leading-relaxed">
                  {c.compensationDisplay.relocationPolicy}
                </p>
                {c.compensationDisplay.expatriateTerms && (
                  <div className="rounded-lg bg-indigo-50 border border-indigo-200 p-3 text-xs text-indigo-950 leading-relaxed">
                    <strong className="block mb-1">Approved expatriate assignment support:</strong>
                    {c.compensationDisplay.expatriateTerms}
                  </div>
                )}
              </div>
            </aside>
          </div>
        </div>
      </main>

      {/* Persistent Mobile CTA Bar */}
      {canClickApply && (
        <div className="fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md px-4 pt-3 safe-area-bottom lg:hidden">
          <div className="mx-auto max-w-lg flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-slate-900">{c.title}</p>
              <p className="text-[11px] text-slate-600">
                {isInterest ? "Proposed POS · Provisional" : "Enugu · On-site"}
              </p>
            </div>
            <Link
              href={actionHref}
              className="shrink-0 min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[#ff651f] px-5 py-2.5 text-sm font-bold text-black hover:bg-orange-400"
            >
              {actionLabel}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}

      <PublicFooter />
    </div>
  );
}
