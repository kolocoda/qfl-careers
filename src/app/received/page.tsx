"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Mail, ArrowRight } from "lucide-react";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";

interface StoredReceipt {
  intakeType: "application" | "interest";
  postingTitle: string;
  reference: string;
  nextSteps: string;
  timeline?: string | null;
}

export default function ReceivedPage() {
  const [receipt, setReceipt] = useState<StoredReceipt | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("qfl_last_receipt");
      if (raw) {
        setReceipt(JSON.parse(raw));
      }
    } catch {
      // ignore
    } finally {
      setLoaded(true);
    }
  }, []);

  return (
    <div className="min-h-screen flex flex-col">
      <PublicHeader />
      <main id="main-content" className="response-page flex-1 mx-auto w-full max-w-2xl px-4 py-14 sm:px-6">
        {!loaded ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading confirmation…
          </div>
        ) : receipt ? (
          <div className="rounded-2xl border border-emerald-200 bg-white p-8 shadow-xs">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
            </div>

            <h1 className="mt-5 text-2xl sm:text-3xl font-bold text-slate-900">
              {receipt.intakeType === "interest" ? "Interest registered" : "Application received"}
            </h1>

            <p className="mt-2 text-base text-slate-700">
              Thank you for your submission for <strong>{receipt.postingTitle}</strong> at Quantum Forge Labs.
            </p>

            <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Attempt reference
              </p>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {receipt.reference}
              </p>
            </div>

            <p className="mt-5 text-sm text-slate-700 leading-relaxed">{receipt.nextSteps}</p>
            {receipt.timeline && (
              <p className="mt-2 text-sm text-slate-600">{receipt.timeline}</p>
            )}

            <div className="mt-5 flex items-start gap-2.5 rounded-lg bg-teal-50 border border-teal-200 p-4 text-xs text-teal-950">
              <Mail className="h-4 w-4 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                A confirmation email with your official submission reference has been queued to your email address. Need a correction or human review? Visit our{" "}
                <Link href="/privacy" className="font-semibold underline">
                  Privacy &amp; Support page
                </Link>
                .
              </span>
            </div>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href="/jobs"
                className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#0b1117] px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
              >
                Explore other roles
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                href="/hiring-process"
                className="min-h-[44px] inline-flex items-center rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                How QFL hires
              </Link>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
            <h1 className="text-2xl font-bold text-slate-900">Submission confirmation</h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              For your privacy, confirmation details are only shown in the browser session immediately after submitting. Please check your email inbox for your Quantum Forge Labs reference number.
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Link
                href="/jobs"
                className="min-h-[44px] inline-flex items-center rounded-lg bg-orange-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-orange-700"
              >
                Browse open roles
              </Link>
              <Link
                href="/privacy"
                className="min-h-[44px] inline-flex items-center rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Request support
              </Link>
            </div>
          </div>
        )}
      </main>
      <PublicFooter />
    </div>
  );
}
