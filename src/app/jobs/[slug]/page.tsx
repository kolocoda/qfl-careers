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
  Sparkles,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { ShareRoleButtons } from "@/components/ShareRoleButtons";
import { getPublicPostingBySlug } from "@/services/jobs-service";
import { formatWatDateTime, getAppOrigin } from "@/lib/env";
import { safeJsonLdStringify, sanitizeInternalReturnPath } from "@/lib/security/url-safety";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const posting = await getPublicPostingBySlug(slug);
  if (!posting) {
    return { title: "Role unavailable", robots: { index: false, follow: false } };
  }
  const suffix = posting.intakeType === "interest" ? " (Expression of Interest)" : "";
  return {
    title: `${posting.content.title}${suffix}`,
    description: posting.content.overview,
    alternates: { canonical: `${getAppOrigin()}/jobs/${posting.slug}` },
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

  const posting = await getPublicPostingBySlug(slug);
  if (!posting) {
    notFound();
  }

  const c = posting.content;
  const isInterest = posting.intakeType === "interest";
  const isOpen = posting.status === "open";
  const canonicalUrl = `${getAppOrigin()}/jobs/${posting.slug}`;
  const actionHref = isInterest ? `/jobs/${posting.slug}/interest` : `/jobs/${posting.slug}/apply`;
  const actionLabel = isInterest ? "Register interest" : "Apply for this role";

  // PRD 6.2 & A03/A09: Add JobPosting JSON-LD ONLY to open employment postings (exclude interest, closed, paused, vendor)
  const jobPostingJsonLd =
    isOpen && !isInterest
      ? {
          "@context": "https://schema.org/",
          "@type": "JobPosting",
          title: c.title,
          description: [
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
    <div className="min-h-screen flex flex-col bg-white">
      <PublicHeader active="jobs" />

      {jobPostingJsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLdStringify(jobPostingJsonLd) }}
        />
      )}

      <main id="main-content" className="role-detail wrap flex-1 pt-6 pb-32 lg:pb-20">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Link
            href={returnTo}
            className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to {isInterest ? "expressions of interest" : "open roles"}
          </Link>
          <ShareRoleButtons url={canonicalUrl} title={c.title} />
        </div>

        {/* Status banners for Closed / Paused / Proposed POS */}
        {posting.status === "closed" && (
          <div className="mb-6 rounded-xl border border-slate-300 bg-slate-100 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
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

        {posting.status === "paused" && (
          <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-5">
            <h2 className="text-base font-bold text-amber-950">Intake temporarily paused</h2>
            <p className="mt-1 text-sm text-amber-900">
              QFL has paused new submissions for this posting while reviewing current applications. Please check back later or browse other roles.
            </p>
          </div>
        )}

        {isInterest && isOpen && (
          <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-5">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-900">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Proposed Role · Expression of Interest
            </div>
            <p className="mt-1.5 text-sm text-amber-950 leading-relaxed">
              This proposed Point-of-Sale role is subject to funding, timing and final package approval. Registering your interest does not constitute an application for an open vacancy; if funding is confirmed, QFL may invite you to review final terms and apply.
            </p>
          </div>
        )}

        {/* Role Header Card */}
        <div className="role-intro">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="eyebrow">
              {c.department}
            </span>
            <span className="rounded-md bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
              {c.productLine}
            </span>
            {isInterest && (
              <span className="rounded-md bg-amber-100 px-2.5 py-1 font-bold text-amber-950">
                Expression of interest
              </span>
            )}
            {c.classification === "expatriate" && (
              <span className="rounded-md bg-indigo-50 px-2.5 py-1 font-bold text-indigo-800 border border-indigo-200">
                Expatriate leadership assignment
              </span>
            )}
          </div>

          <div className="mt-4 flex flex-col lg:flex-row lg:items-start justify-between gap-6">
            <div>
              <h1 className="page-title text-slate-900">
                {c.title}
                {isInterest && (
                  <span className="ml-2.5 inline-block align-middle rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
                    Expression of interest
                  </span>
                )}
              </h1>
              <p className="mt-4 text-lg text-slate-700 leading-relaxed max-w-3xl">
                {c.overview}
              </p>
            </div>

            {isOpen && (
              <div className="hidden lg:block shrink-0">
                <Link
                  href={actionHref}
                  className="min-h-[48px] inline-flex items-center gap-2 rounded-lg bg-orange-600 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-orange-700 active:scale-[0.98] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                >
                  {actionLabel}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>

          {/* Metadata Grid */}
          <dl className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 border-t border-slate-100 pt-6 text-sm">
            <div>
              <dt className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                Location
              </dt>
              <dd className="mt-1 font-medium text-slate-900">{c.location}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Reports to
              </dt>
              <dd className="mt-1 font-medium text-slate-900">{c.reportsTo}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Briefcase className="h-3.5 w-3.5" aria-hidden="true" />
                Engagement &amp; Pattern
              </dt>
              <dd className="mt-1 font-medium text-slate-900">
                {c.engagement} · {c.workPattern}
              </dd>
            </div>
            <div>
              <dt className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Application deadline
              </dt>
              <dd className="mt-1 font-medium text-slate-900 tabular-nums">
                {posting.closesAt ? formatWatDateTime(posting.closesAt) : "Open until filled"}
              </dd>
            </div>
          </dl>
        </div>

        {/* Content Body */}
        <div className="role-sections grid gap-10 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-8">
            {/* Responsibilities */}
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-lg font-bold text-slate-900">Key responsibilities</h2>
              <div className="mt-4 space-y-5">
                {c.responsibilities.map((sec, idx) => (
                  <div key={idx}>
                    <h3 className="text-sm font-bold text-slate-900">{sec.section}</h3>
                    <ul className="mt-2 space-y-2 text-sm text-slate-700 leading-relaxed list-disc pl-5">
                      {sec.items.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              {c.decisionAuthority && (
                <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-900">
                    Decision authority
                  </p>
                  <p className="mt-1 text-sm text-slate-800">{c.decisionAuthority}</p>
                </div>
              )}
            </section>

            {/* Qualifications & Evidence */}
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-lg font-bold text-slate-900">Qualifications &amp; experience</h2>
              <div className="mt-4">
                <h3 className="text-sm font-bold text-slate-900">Required</h3>
                <ul className="mt-2 space-y-2 text-sm text-slate-700 list-disc pl-5 leading-relaxed">
                  {c.requiredQualifications.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              </div>
              {c.preferredExperience.length > 0 && (
                <div className="mt-5">
                  <h3 className="text-sm font-bold text-slate-900">Preferred</h3>
                  <ul className="mt-2 space-y-2 text-sm text-slate-700 list-disc pl-5 leading-relaxed">
                    {c.preferredExperience.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mt-6 rounded-lg border border-orange-200 bg-orange-50/70 p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-orange-900">
                  Evidence requested in your submission
                </p>
                <p className="mt-1.5 text-sm text-slate-800 leading-relaxed">{c.evidencePrompt}</p>
              </div>
            </section>

            {/* Performance Measures */}
            {c.performanceMeasures.length > 0 && (
              <section className="rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="text-lg font-bold text-slate-900">How performance is measured</h2>
                <dl className="mt-4 divide-y divide-slate-100">
                  {c.performanceMeasures.map((m, i) => (
                    <div key={i} className="py-3 first:pt-0 last:pb-0 sm:grid sm:grid-cols-3 sm:gap-4">
                      <dt className="text-sm font-semibold text-slate-900">{m.metric}</dt>
                      <dd className="mt-1 sm:mt-0 sm:col-span-2 text-sm text-slate-700">{m.description}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </div>

          {/* Right Rail: Compensation, Enugu On-Site & Process */}
          <aside className="space-y-6">
            <div className="salary-panel p-6">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-900">
                {c.compensationDisplay.provisional ? "Provisional base salary range" : "Approved base compensation"}
              </p>
              <p className="mt-2 text-base font-bold text-slate-900 tabular-nums">
                {c.compensationDisplay.summaryText}
              </p>

              {c.compensationDisplay.variableCompNotes.length > 0 && (
                <ul className="mt-3 space-y-2 border-t border-slate-300 pt-3 text-xs text-slate-700 leading-relaxed">
                  {c.compensationDisplay.variableCompNotes.map((note, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-slate-700 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Enugu On-site & Relocation */}
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-orange-600" aria-hidden="true" />
                Enugu on-site &amp; relocation terms
              </h2>
              <p className="mt-2 text-xs text-slate-700 leading-relaxed">
                {c.compensationDisplay.relocationPolicy}
              </p>
              {c.compensationDisplay.expatriateTerms && (
                <div className="mt-3 rounded-lg bg-indigo-50 border border-indigo-200 p-3 text-xs text-indigo-950 leading-relaxed">
                  <strong className="block mb-1">Approved expatriate assignment support:</strong>
                  {c.compensationDisplay.expatriateTerms}
                </div>
              )}
            </div>

            {/* Process summary */}
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-bold text-slate-900">Application process</h2>
              <p className="mt-2 text-xs text-slate-700 leading-relaxed">
                Takes under 5 minutes. Attach your PDF CV (up to 5 MB), provide a short note and answer {posting.questions.length} role-specific question{posting.questions.length === 1 ? "" : "s"}. No candidate account required.
              </p>
              {c.approvedTimeline && !isInterest && (
                <p className="mt-2 text-xs text-slate-600">{c.approvedTimeline}</p>
              )}
              {isOpen && (
                <Link
                  href={actionHref}
                  className="mt-4 w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 transition-colors"
                >
                  {actionLabel}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              )}
            </div>
          </aside>
        </div>
      </main>

      {/* Persistent Mobile CTA Bar (PRD 6.3 + web-ui-ux-design safe area) */}
      {isOpen && (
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
              className="shrink-0 min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-700"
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
