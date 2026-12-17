import type { Metadata } from "next";
import { Suspense } from "react";
import { PublicHeader } from "@/components/PublicHeader";
import { PublicFooter } from "@/components/PublicFooter";
import { PrivacyRequestForm } from "@/components/PrivacyRequestForm";

export const metadata: Metadata = {
  title: "Recruitment Privacy Notice (NDPA 2023)",
  description: "How Quantum Forge Labs collects, protects, evaluates and retains candidate data under NDPA 2023.",
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <PublicHeader active="privacy" />
      <main id="main-content" className="privacy-page flex-1 mx-auto w-full max-w-4xl px-4 py-12 sm:px-6 space-y-8">
        <div>
          <p className="eyebrow">
            Notice Version 2026-12-15-v1 · Nigeria Data Protection Act 2023
          </p>
          <h1 className="page-title">
            Recruitment privacy notice
          </h1>
          <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
            Quantum Forge Labs (Enugu, Nigeria) is the data controller for personal information submitted through QFL Careers. This notice explains what we collect, how AI assistance works, who receives your data, how long we keep it and how you can exercise your rights.
          </p>
        </div>

        <div className="notice-body">
          <section>
            <h2 className="text-base font-bold text-slate-900">1. What we collect &amp; lawful basis</h2>
            <p className="mt-1">
              We collect your contact details, city/country, availability, CV (PDF/DOCX), short note, role-specific answers, optional professional links and optional referee details. We process this information to evaluate your candidacy or expression of interest and take steps at your request prior to entering an employment contract, or based on your explicit consent where applicable (such as future-role contact).
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">2. How AI contributes &amp; your right to human review</h2>
            <p className="mt-1">
              QFL may use AI-assisted parsing and evidence matching against approved role rubrics to help recruiters review applications consistently. Direct identifiers and protected characteristics (name, email, phone, age, gender, nationality, religion, marital status) are stripped before automated scoring. AI never makes hiring or rejection decisions. You may opt out of AI screening directly on the application form or request human review below at any time without penalty.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">3. Private storage, access &amp; retention</h2>
            <p className="mt-1">
              CVs are stored in private access-controlled storage, scanned before opening and accessible only to authorised hiring staff assigned to your requisition. Default retention is <strong>12 months</strong> after final recruitment disposition or interest campaign closure, after which CVs, extracted text, answers, evaluations and referee responses are permanently deleted or anonymised.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold text-slate-900">4. Your rights under NDPA 2023</h2>
            <p className="mt-1">
              You have the right to access, correct, withdraw or request erasure of your recruitment data, or object to automated assistance. Use the request form below or email{" "}
              <span className="font-mono text-slate-900">careers-support@quantumforgelabs.com</span>.
            </p>
          </section>
        </div>

        <Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading privacy request form…</div>}>
          <PrivacyRequestForm />
        </Suspense>
      </main>
      <PublicFooter />
    </div>
  );
}
