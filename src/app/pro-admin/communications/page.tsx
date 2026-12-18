import { redirect } from "next/navigation";
import { desc, isNull } from "drizzle-orm";
import { getScopedRequisitionIds, getServerStaffSession } from "@/lib/auth";
import { getDb } from "@/db/client";
import { applications, emailMessages } from "@/db/schema";
import { isEmailTestSinkOnly } from "@/lib/env";
import { maskSecretTokensInText } from "@/lib/crypto";
import { AdminShell } from "@/components/admin/AdminShell";
import { Mail, CheckCircle2, AlertCircle, ShieldAlert } from "lucide-react";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminCommunicationsPage() {
  const session = await getServerStaffSession();
  if (!session) redirect("/pro-admin/login");

  if (session.role !== "admin" && session.role !== "recruiter") {
    return (
      <AdminShell session={session}>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
          <h1 className="text-lg font-bold">Restricted to HR / Recruiting Staff</h1>
          <p className="mt-1 text-sm">
            Global outbound communications logs are only accessible to Admin and Recruiter roles.
          </p>
        </div>
      </AdminShell>
    );
  }

  const db = await getDb();
  const scopedReqIds = await getScopedRequisitionIds(session);
  const rawMessages = await db
    .select()
    .from(emailMessages)
    .orderBy(desc(emailMessages.createdAt))
    .limit(250);

  let messages = rawMessages;
  if (scopedReqIds !== null) {
    const scopedApps = await db
      .select({ id: applications.id, requisitionId: applications.requisitionId })
      .from(applications)
      .where(isNull(applications.deletedAt));
    const allowedAppIds = new Set(
      scopedApps
        .filter((a) => Boolean(a.requisitionId && scopedReqIds.includes(a.requisitionId)))
        .map((a) => a.id)
    );
    messages = rawMessages.filter((m) => Boolean(m.applicationId && allowedAppIds.has(m.applicationId)));
  }
  messages = messages.slice(0, 100);

  const testSink = isEmailTestSinkOnly();

  return (
    <AdminShell session={session}>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Communications Log</h1>
            <p className="mt-1 text-sm text-slate-600">
              All versioned outbound candidate, referee, and privacy messages (single-use secret tokens redacted).
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
              testSink
                ? "border-amber-300 bg-amber-50 text-amber-900"
                : "border-emerald-300 bg-emerald-50 text-emerald-900"
            }`}
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            {testSink ? "Local Test Mail Sink Active (.local-data/mail-sink)" : "Live Resend Provider Active"}
          </span>
        </div>

        <div className="space-y-3">
          {messages.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              No outbound emails recorded yet.
            </div>
          ) : (
            messages.map((m) => {
              const ok = m.status === "sent" || m.status === "delivered";
              const bad = m.status === "failed" || m.status === "bounced" || m.status === "complained";
              return (
                <article key={m.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-slate-900">{m.subject}</span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                        {m.templateName} ({m.templateVersion})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          ok
                            ? "bg-emerald-50 text-emerald-800"
                            : bad
                            ? "bg-red-50 text-red-800"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {ok ? (
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        ) : bad ? (
                          <AlertCircle className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        )}
                        {m.status}
                      </span>
                      <span className="text-xs text-slate-400">
                        {new Date(m.createdAt).toLocaleString("en-GB")}
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600">
                    To: <span className="font-mono">{m.recipientEmail}</span>
                    {m.errorMessage && (
                      <span className="ml-2 text-red-700 font-semibold">· Note: {m.errorMessage}</span>
                    )}
                  </p>
                  <details className="pt-1">
                    <summary className="cursor-pointer text-xs font-semibold text-orange-700 hover:underline">
                      Inspect rendered message body
                    </summary>
                    <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-700">
                      {maskSecretTokensInText(m.textBody, m.templateName)}
                    </pre>
                  </details>
                </article>
              );
            })
          )}
        </div>
      </div>
    </AdminShell>
  );
}
