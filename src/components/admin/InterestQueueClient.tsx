"use client";

import { useState } from "react";
import Link from "next/link";
import { Sparkles, Send, CheckCircle2, ArrowUpRight } from "lucide-react";

interface InterestRow {
  id: string;
  receiptRef: string;
  candidateName: string;
  candidateEmail: string;
  candidateCity: string;
  candidateCountry: string;
  postingTitle: string;
  stage: string;
  createdAt: string;
}

interface OpenRoleOption {
  id: string;
  slug: string;
  title: string;
}

export function InterestQueueClient({
  items,
  openRoles,
  canDecide,
}: {
  items: InterestRow[];
  openRoles: OpenRoleOption[];
  canDecide: boolean;
}) {
  const [selectedPosting, setSelectedPosting] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const invite = async (interestId: string) => {
    const targetPostingId = selectedPosting[interestId] || openRoles[0]?.id;
    if (!targetPostingId) return;
    setBusyId(interestId);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/pro-admin/applications/${interestId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "invite_interest", targetPostingId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "Failed to send invitation.");
      setMessage({
        tone: "ok",
        text: `Signed invitation link emailed (${data.inviteId || "sent"}). Original interest record preserved.`,
      });
    } catch (e) {
      setMessage({ tone: "err", text: e instanceof Error ? e.message : "Unable to invite registrant." });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 border border-indigo-200 px-3 py-1 text-xs font-semibold text-indigo-800">
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Separate Talent-Pool Workflow (Proposed POS Roles)
        </div>
        <h1 className="mt-2 text-2xl font-bold text-slate-900">POS Interest Queue</h1>
        <p className="mt-1 text-sm text-slate-600">
          Registrants for proposed QFL POS / Fintech roles (QFL-058–QFL-064) are strictly separated from funded employment
          applications, cannot enter Offer/Hired directly, and convert only via a signed invitation to an open funded role.
        </p>
      </div>

      {message && (
        <div
          role={message.tone === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-sm font-medium flex items-center gap-2 ${
            message.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {message.tone === "ok" && <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
          <span>{message.text}</span>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Registrant</th>
                <th className="px-4 py-3">Proposed POS Role</th>
                <th className="px-4 py-3">Location</th>
                <th className="px-4 py-3">Received</th>
                {canDecide && <th className="px-4 py-3">Invite to Funded Opening</th>}
                <th className="px-4 py-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={canDecide ? 6 : 5} className="px-5 py-10 text-center text-sm text-slate-500">
                    No POS interest registrations yet.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{item.candidateName}</p>
                      <p className="text-xs text-slate-500">{item.candidateEmail}</p>
                      <p className="font-mono text-[10px] text-slate-400">{item.receiptRef}</p>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800">{item.postingTitle}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {item.candidateCity}, {item.candidateCountry}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {new Date(item.createdAt).toLocaleDateString("en-GB")}
                    </td>
                    {canDecide && (
                      <td className="px-4 py-3">
                        {openRoles.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`Target funded role for ${item.candidateName}`}
                              value={selectedPosting[item.id] || openRoles[0]?.id || ""}
                              onChange={(e) =>
                                setSelectedPosting((prev) => ({ ...prev, [item.id]: e.target.value }))
                              }
                              className="min-h-[34px] max-w-[200px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                            >
                              {openRoles.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.title}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void invite(item.id)}
                              className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                            >
                              <Send className="h-3 w-3" aria-hidden="true" />
                              Invite
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">No open funded roles</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/pro-admin/applications/${item.id}`}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-800 hover:border-indigo-400"
                      >
                        View
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
