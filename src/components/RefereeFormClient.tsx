"use client";

import { useState } from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";

interface RefereeFormProps {
  token: string;
  refereeName: string;
  candidateName: string;
  roleTitle: string;
}

export function RefereeFormClient({
  token,
  refereeName,
  candidateName,
  roleTitle,
}: RefereeFormProps) {
  const [declined, setDeclined] = useState(false);
  const [declineReason, setDeclineReason] = useState("");
  const [relationshipConfirmed, setRelationshipConfirmed] = useState("");
  const [workedTogetherDates, setWorkedTogetherDates] = useState("");
  const [rolePerformanceSummary, setRolePerformanceSummary] = useState("");
  const [strengths, setStrengths] = useState("");
  const [concerns, setConcerns] = useState("");
  const [wouldRehire, setWouldRehire] = useState<"yes" | "with_reservations" | "no" | "unable_to_say">("yes");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<"completed" | "declined" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/references/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          declined
            ? { declined: true, declineReason }
            : {
                declined: false,
                relationshipConfirmed,
                workedTogetherDates,
                rolePerformanceSummary,
                strengths,
                concerns,
                wouldRehire,
              }
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message || "Could not submit reference.");
      } else {
        setDone(json.status);
      }
    } catch {
      setError("Network error submitting response.");
    } finally {
      setSubmitting(false);
    }
  };

  if (done) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-white p-8 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden="true" />
        <h2 className="mt-4 text-2xl font-bold text-slate-900">
          {done === "declined" ? "Response recorded" : "Thank you for your reference"}
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          This single-use link has now been closed. Your response is accessible only to authorised Quantum Forge Labs hiring staff.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-5">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-teal-800">
          Confidential Single-Use Reference Request
        </p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">
          Reference for {candidateName}
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Hello {refereeName}. {candidateName} listed you as a referee for <strong>{roleTitle}</strong> at Quantum Forge Labs. Your response will only be visible to authorised QFL hiring staff.
        </p>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-900">
          <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setDeclined(false)}
          className={`min-h-[42px] rounded-lg px-4 text-sm font-semibold border ${
            !declined ? "bg-[#0b1117] text-white border-[#0b1117]" : "bg-white text-slate-700 border-slate-300"
          }`}
        >
          Provide reference
        </button>
        <button
          type="button"
          onClick={() => setDeclined(true)}
          className={`min-h-[42px] rounded-lg px-4 text-sm font-semibold border ${
            declined ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-700 border-slate-300"
          }`}
        >
          Decline to provide reference
        </button>
      </div>

      {declined ? (
        <div>
          <label htmlFor="declineReason" className="block text-sm font-semibold text-slate-800">
            Optional reason for declining (declining carries no penalty to the candidate)
          </label>
          <textarea
            id="declineReason"
            rows={3}
            value={declineReason}
            onChange={(e) => setDeclineReason(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 p-3 text-sm"
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="rel" className="block text-sm font-semibold text-slate-800">
                Your professional relationship <span className="text-red-600">*</span>
              </label>
              <input
                id="rel"
                required
                value={relationshipConfirmed}
                onChange={(e) => setRelationshipConfirmed(e.target.value)}
                placeholder="e.g. Direct line manager at ..."
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="dates" className="block text-sm font-semibold text-slate-800">
                Approximate dates worked together <span className="text-red-600">*</span>
              </label>
              <input
                id="dates"
                required
                value={workedTogetherDates}
                onChange={(e) => setWorkedTogetherDates(e.target.value)}
                placeholder="e.g. Jan 2022 – Aug 2025"
                className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="perf" className="block text-sm font-semibold text-slate-800">
              Role-related work &amp; key responsibilities observed <span className="text-red-600">*</span>
            </label>
            <textarea
              id="perf"
              rows={4}
              required
              value={rolePerformanceSummary}
              onChange={(e) => setRolePerformanceSummary(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="strengths" className="block text-sm font-semibold text-slate-800">
              Key strengths
            </label>
            <textarea
              id="strengths"
              rows={2}
              value={strengths}
              onChange={(e) => setStrengths(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="concerns" className="block text-sm font-semibold text-slate-800">
              Development areas or considerations (optional)
            </label>
            <textarea
              id="concerns"
              rows={2}
              value={concerns}
              onChange={(e) => setConcerns(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
            />
          </div>

          <div>
            <label htmlFor="rehire" className="block text-sm font-semibold text-slate-800">
              Would you work with or rehire {candidateName}?
            </label>
            <select
              id="rehire"
              value={wouldRehire}
              onChange={(e) => setWouldRehire(e.target.value as typeof wouldRehire)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="yes">Yes, without reservation</option>
              <option value="with_reservations">Yes, with some reservations</option>
              <option value="no">No</option>
              <option value="unable_to_say">Unable to say</option>
            </select>
          </div>
        </div>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="min-h-[46px] rounded-lg bg-orange-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-60"
      >
        {submitting ? "Submitting…" : declined ? "Confirm decline" : "Submit confidential reference"}
      </button>
    </form>
  );
}

