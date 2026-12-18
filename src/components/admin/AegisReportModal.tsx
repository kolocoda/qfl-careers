"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, Download, FileText, LoaderCircle, Mail, Search, ShieldCheck, X } from "lucide-react";
import {
  defaultWindows,
  frequencies,
  periodError,
  periodLabel,
  reportDates,
  windows,
  type Frequency,
  type ReportWindow,
} from "@/lib/aegis-report-period";
import { staffFetch } from "@/lib/passkey-client";

const endpoint = "/api/v1/pro-admin/aegis/reports";
const field =
  "mt-1.5 block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900";
const button =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-3.5 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-45";
type Recipient = { id: string; name: string; email: string };
type Mode = "live" | "local" | "dry-run";

export function AegisReportModal({ canManage }: { canManage: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="min-h-[38px] inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/20 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/15"
      >
        <FileText size={15} aria-hidden /> Generate report
      </button>
      {open && <ReportDialog canManage={canManage} dismiss={() => setOpen(false)} />}
    </>
  );
}

function ReportDialog({ canManage, dismiss }: { canManage: boolean; dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [frequency, setFrequency] = useState<Frequency>("Monthly");
  const [windowName, setWindow] = useState<ReportWindow>("This month");
  const [dates, setDates] = useState(() => reportDates("This month"));
  const [recipients, setRecipients] = useState<Recipient[]>();
  const [mode, setMode] = useState<Mode>();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const invalid = periodError(dates);

  useEffect(() => {
    const el = dialog.current!;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    el.showModal();
    const controller = new AbortController();
    if (canManage) {
      fetch(endpoint + "?recipients=1", { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error();
          const data = await response.json();
          setRecipients(data.recipients);
          setMode(data.mode);
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setError("Could not load administrators. Reopen this dialog to try again.");
        });
    }
    return () => {
      controller.abort();
      el.close();
      document.body.style.overflow = previous;
    };
  }, [canManage]);

  const visible = (recipients || []).filter((r) =>
    review ? selected.includes(r.id) : (r.name + " " + r.email).toLowerCase().includes(query.toLowerCase().trim()),
  );
  const all = visible.every((r) => selected.includes(r.id));
  const choose = (ids: string[], add: boolean) => {
    setSelected((prev) => (add ? [...new Set([...prev, ...ids])] : prev.filter((id) => !ids.includes(id))));
    setMessage("");
  };
  function changeWindow(value: ReportWindow) {
    setWindow(value);
    if (value !== "Date range") setDates(reportDates(value));
    setMessage("");
  }
  async function generate(email: boolean) {
    if (busy || invalid || (email && (!review || !selected.length))) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await staffFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          frequency,
          ...dates,
          ...(email ? { action: "email", recipientIds: selected } : { action: "download" }),
        }),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/pdf")) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error?.message || "Unable to generate the PDF. Check your session.");
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download =
        response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ||
        "aegis-security-report.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      if (!email) {
        setMessage("PDF download started. No email was sent.");
        return;
      }
      const {
        accepted,
        failed,
        mode: resultMode,
      }: { accepted: number; failed: string[]; mode: Mode } = JSON.parse(
        decodeURIComponent(response.headers.get("X-Aegis-Delivery")!),
      );
      setSelected(failed);
      setQuery("");
      setReview(false);
      setMessage(
        "PDF download started. " +
          (resultMode === "live"
            ? `Mail provider accepted ${accepted} of ${selected.length} messages.`
            : resultMode === "local"
              ? `${accepted} saved locally. No external mail sent.`
              : "Dry run complete. No external mail sent."),
      );
      if (failed.length)
        setError(
          `${failed.length} unsuccessful. Only those recipients remain selected. Check delivery logs before retrying.`,
        );
    } catch (err) {
      setError(
        (err instanceof Error ? err.message : "Request failed.") +
          (email ? " Check delivery logs before retrying." : ""),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="report-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) dismiss();
      }}
      className="fixed inset-0 m-auto max-h-[94dvh] w-[min(650px,94vw)] max-w-none overflow-hidden rounded-xl bg-white p-0 text-left text-sm font-normal text-slate-900 shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-[3px]"
    >
      <div className="flex max-h-[94dvh] flex-col">
        <div className="flex shrink-0 items-start justify-between gap-3 border-t-4 border-orange-500 bg-[#0b1219] px-5 py-5 text-white sm:px-7">
          <div>
            <div className="mb-2 flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-widest text-orange-400">
              <ShieldCheck size={16} /> AEGIS / QFL Careers
            </div>
            <h2 id="report-title" className="text-[23px] font-semibold leading-tight">
              {review ? "Confirm report delivery" : "Generate security report"}
            </h2>
            <p className="mt-1.5 text-[13px] leading-5 text-slate-300">
              {review
                ? "Each administrator will receive a separate copy of the same PDF."
                : "Threat activity, scan results and recommended actions in a three-page PDF."}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={dismiss}
            aria-label="Close report"
            className="rounded-lg p-2 hover:bg-white/10"
          >
            <X size={18} />
          </button>
        </div>
        <div key={String(review)} className="min-h-0 overflow-y-auto px-5 py-5 sm:px-7">
          <fieldset disabled={busy}>
            {!review && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
                <label className="text-[13px] font-semibold">
                  Report frequency
                  <select
                    value={frequency}
                    className={field}
                    onChange={(e) => {
                      const value = e.target.value as Frequency;
                      setFrequency(value);
                      changeWindow(defaultWindows[value]);
                    }}
                  >
                    {frequencies.map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
                <label className="text-[13px] font-semibold">
                  Reporting window
                  <select
                    value={windowName}
                    onChange={(e) => changeWindow(e.target.value as ReportWindow)}
                    className={field}
                  >
                    {windows.map((w) => (
                      <option key={w}>{w}</option>
                    ))}
                  </select>
                </label>
                {windowName === "Date range" &&
                  (["from", "to"] as const).map((key) => (
                    <label className="text-[13px] font-semibold" key={key}>
                      {key === "from" ? "Start date" : "End date"}
                      <input
                        type="date"
                        className={field}
                        value={dates[key]}
                        onChange={(e) => {
                          setDates({ ...dates, [key]: e.target.value });
                          setMessage("");
                        }}
                      />
                    </label>
                  ))}
              </div>
            )}
            <div className={`flex items-start gap-3 rounded-lg bg-slate-50 p-3.5 ${review ? "" : "mt-4"}`}>
              <CalendarDays size={18} className="mt-0.5 shrink-0 text-teal-700" />
              <div>
                {invalid ? (
                  <p role="alert" className="text-red-700">
                    {invalid}
                  </p>
                ) : (
                  <>
                    <p className="font-semibold">
                      {periodLabel(dates)} <span className="text-xs text-slate-600">· WAT</span>
                    </p>
                    <p className="mt-1 text-xs leading-5 text-slate-600">
                      {frequency} report · One-time export. Data stops at generation.
                    </p>
                  </>
                )}
              </div>
            </div>
            {canManage && (
              <div className="mt-5">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <h3 className="font-semibold tracking-normal">
                    Email recipients{" "}
                    <span className="ml-1 text-xs font-normal text-slate-500">{selected.length} selected</span>
                  </h3>
                  {!review && !!visible.length && (
                    <button
                      type="button"
                      className="text-xs font-semibold text-teal-800 hover:underline"
                      onClick={() =>
                        choose(
                          visible.map((r) => r.id),
                          !all,
                        )
                      }
                    >
                      {all ? "Deselect" : "Select"} {query.trim() ? "matches" : "all"}
                    </button>
                  )}
                </div>
                {!review && (
                  <label className="relative block">
                    <Search size={16} className="absolute top-3 left-3 text-slate-500" />
                    <input
                      type="search"
                      aria-label="Search administrators"
                      placeholder="Search by name or masked email"
                      className={field + " pl-9!"}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                )}
                <div className="mt-2 max-h-44 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200">
                  {visible.map((r) => (
                    <label
                      key={r.id}
                      className={
                        "flex items-center gap-3 px-3 py-2.5 " +
                        (review
                          ? ""
                          : selected.includes(r.id)
                            ? "cursor-pointer bg-teal-50"
                            : "cursor-pointer hover:bg-slate-50")
                      }
                    >
                      {!review && (
                        <input
                          type="checkbox"
                          checked={selected.includes(r.id)}
                          onChange={(e) => choose([r.id], e.target.checked)}
                          className="size-4 shrink-0"
                        />
                      )}
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        <span className="block text-[13px] font-medium">{r.name}</span>
                        <span className="block text-xs text-slate-600">{r.email}</span>
                      </span>
                      <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-slate-500">
                        Admin
                      </span>
                    </label>
                  ))}
                  {!visible.length && (
                    <p className="p-4 text-center text-xs text-slate-600">
                      {recipients
                        ? "No matching administrators."
                        : error
                          ? "List unavailable."
                          : "Loading administrators…"}
                    </p>
                  )}
                </div>
                <p className="mt-3 text-xs leading-5 text-slate-600">
                  {mode && mode !== "live"
                    ? "Test mode is active. No email will leave this environment."
                    : review
                      ? "Confirm the recipients above. A passkey check may be required."
                      : "Only active administrators can receive this confidential report."}
                </p>
              </div>
            )}
          </fieldset>
        </div>
        <div className="shrink-0 border-t border-slate-200 px-5 py-4 sm:px-7">
          {message && (
            <p className="mb-3 text-[13px] text-teal-800" role="status">
              {message}
            </p>
          )}
          {error && (
            <p className="mb-3 text-[13px] text-red-800" role="alert">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => (review ? setReview(false) : dismiss())}
              className={button + " mr-auto px-1! text-slate-700 hover:text-black"}
            >
              {review ? "Back" : message ? "Done" : "Cancel"}
            </button>
            {!review && (
              <button
                type="button"
                disabled={busy || !!invalid}
                className={button + " border border-slate-300 hover:bg-slate-50"}
                onClick={() => generate(false)}
              >
                {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Download size={15} />} Download PDF
              </button>
            )}
            {canManage && (
              <button
                type="button"
                disabled={busy || !!invalid || !selected.length}
                className={button + " bg-orange-500 text-black hover:bg-orange-400 max-sm:w-full"}
                onClick={() => {
                  if (review) void generate(true);
                  else {
                    setMessage("");
                    setError("");
                    setReview(true);
                  }
                }}
              >
                {busy && review ? <LoaderCircle size={15} className="animate-spin" /> : <Mail size={15} />}
                {review ? (mode === "live" ? "Confirm & send" : "Confirm test delivery") : "Download + Email"}
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
