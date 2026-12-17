import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { ApplicationFormClient } from "@/components/ApplicationFormClient";
import { getPublicPostingBySlug } from "@/services/jobs-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Register Interest — Proposed POS Role",
  robots: { index: false, follow: false },
};

export default async function InterestPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const posting = await getPublicPostingBySlug(slug);
  if (!posting) notFound();
  if (posting.intakeType === "application") {
    redirect(`/jobs/${slug}/apply`);
  }

  return (
    <div className="min-h-screen flex flex-col">
      <PublicHeader active="jobs" />
      <main id="main-content" className="flex-1 mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <Link
          href={`/jobs/${slug}`}
          className="mb-5 inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to proposed role brief
        </Link>

        {posting.status !== "open" ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
            <h1 className="text-xl font-bold text-slate-900">Interest campaign closed</h1>
            <p className="mt-2 text-sm text-slate-600">
              This proposed campaign is no longer accepting expressions of interest.
            </p>
            <Link
              href="/jobs"
              className="mt-5 inline-flex min-h-[44px] items-center rounded-lg bg-orange-600 px-5 text-sm font-semibold text-white hover:bg-orange-700"
            >
              Browse open roles
            </Link>
          </div>
        ) : (
          <Suspense fallback={<div className="p-8 text-sm text-slate-500">Loading interest form…</div>}>
            <ApplicationFormClient
              posting={{
                id: posting.id,
                slug: posting.slug,
                postingVersionId: posting.postingVersionId,
                versionNumber: posting.versionNumber,
                intakeType: "interest",
                title: posting.content.title,
                department: posting.content.department,
                location: posting.content.location,
                workPattern: posting.content.workPattern,
                compensationSummary: posting.content.compensationDisplay.summaryText,
                questions: posting.questions,
              }}
              noticeVersion="2026-12-15-v1"
            />
          </Suspense>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}

