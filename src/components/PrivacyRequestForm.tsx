"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, AlertCircle } from "lucide-react";

export function PrivacyRequestForm() {
  const searchParams = useSearchParams();
  const verifyToken = searchParams.get("verify");

  const [verifyStatus, setVerifyStatus] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [type, setType] = useState<"access" | "correction" | "withdrawal" | "deletion" | "human_review">("human_review");
  const [requesterEmail, setRequesterEmail] = useState("");
  const [requesterName, setRequesterName] = useState("");
  const [applicationRef, setApplicationRef] = useState("");
  const [details, setDetails] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleConfirmVerification = async () => {
    if (!verifyToken) return;
    setVerifying(true);
    try {
      const res = await fetch("/api/v1/privacy-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", token: verifyToken }),
      });
      const d = await res.json();
      if (d.verified) {
        setVerifyStatus("Your privacy request email verification is complete. Our privacy administrator has been notified.");
      } else {
        setVerifyStatus("This verification link is invalid or has already been processed.");
      }
    } catch {
      setVerifyStatus("Could not verify link at this time.");
    } finally {
      setVerifying(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setResultMsg(null);
    try {
      const res = await fetch("/api/v1/privacy-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          requesterEmail,
          requesterName: requesterName || undefined,
          applicationRef: applicationRef || undefined,
          details,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json?.error?.message || "Could not submit privacy request.");
      } else {
        setResultMsg(json.message);
        setDetails("");
      }
    } catch {
      setErrorMsg("Network error submitting privacy request.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6">
      <h2 className="text-lg font-bold text-slate-900">Submit a privacy or human-review request</h2>
      <p className="mt-1 text-sm text-slate-600">
        No candidate account is needed. We will email a confirmation link to verify your identity before processing deletion or correction requests.
      </p>

      {verifyToken && !verifyStatus && (
        <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-sm text-teal-950">
            Click below to confirm email ownership for your NDPA 2023 privacy request.
          </p>
          <button
            type="button"
            disabled={verifying}
            onClick={() => void handleConfirmVerification()}
            className="min-h-[40px] shrink-0 rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {verifying ? "Confirming..." : "Confirm Verification"}
          </button>
        </div>
      )}

      {verifyStatus && (
        <div role="status" className="mt-4 rounded-lg border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-950">
          {verifyStatus}
        </div>
      )}

      {resultMsg && (
        <div role="status" className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
          <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{resultMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="priv-type" className="block text-sm font-semibold text-slate-800">
              Request type
            </label>
            <select
              id="priv-type"
              value={type}
              onChange={(e) => setType(e.target.value as typeof type)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="human_review">Request human review / AI concern</option>
              <option value="correction">Correct CV or application details</option>
              <option value="withdrawal">Withdraw active application</option>
              <option value="access">Request copy of my recruitment data</option>
              <option value="deletion">Delete my recruitment records (erasure)</option>
            </select>
          </div>
          <div>
            <label htmlFor="priv-email" className="block text-sm font-semibold text-slate-800">
              Email used in your submission <span className="text-red-600">*</span>
            </label>
            <input
              id="priv-email"
              type="email"
              required
              value={requesterEmail}
              onChange={(e) => setRequesterEmail(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="priv-name" className="block text-sm font-semibold text-slate-800">
              Full name (optional)
            </label>
            <input
              id="priv-name"
              type="text"
              value={requesterName}
              onChange={(e) => setRequesterName(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="priv-ref" className="block text-sm font-semibold text-slate-800">
              Application reference (optional)
            </label>
            <input
              id="priv-ref"
              type="text"
              placeholder="e.g. QFL-APP-..."
              value={applicationRef}
              onChange={(e) => setApplicationRef(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm font-mono"
            />
          </div>
        </div>

        <div>
          <label htmlFor="priv-details" className="block text-sm font-semibold text-slate-800">
            Request details <span className="text-red-600">*</span>
          </label>
          <textarea
            id="priv-details"
            rows={3}
            required
            minLength={10}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Describe what you would like our recruitment privacy team to action..."
            className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="min-h-[44px] rounded-lg bg-[#0b1117] px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {submitting ? "Submitting…" : "Submit privacy request"}
        </button>
      </form>
    </div>
  );
}
