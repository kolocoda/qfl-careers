"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Plus, RefreshCw, AlertTriangle, Shield, Upload } from "lucide-react";
import { CataloguePdfUploadModal } from "./CataloguePdfUploadModal";

interface ProfileRow {
  id: string;
  sourceId: string;
  batch: number;
  batchLabel: string;
  sourcePages: string;
  classification: string;
  title: string;
  department: string;
  productLine: string;
  engagement: string;
  reviewStatus: string;
  locallyEdited: boolean;
  importFlags: string[];
  structuredJd: {
    compensationText: string;
    overview: string;
  };
}

export function CatalogueClient({
  initialProfiles,
  canEdit,
}: {
  initialProfiles: ProfileRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [profiles, setProfiles] = useState(initialProfiles);
  const [q, setQ] = useState("");
  const [batchFilter, setBatchFilter] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);

  const availableBatches = Array.from(
    new Map(profiles.map((p) => [p.batch, p.batchLabel || `Batch 0${p.batch}`])).entries()
  ).sort((a, b) => a[0] - b[0]);

  const filtered = profiles.filter((p) => {
    if (batchFilter && String(p.batch) !== batchFilter) return false;
    if (classFilter && p.classification !== classFilter) return false;
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      return (
        p.sourceId.toLowerCase().includes(needle) ||
        p.title.toLowerCase().includes(needle) ||
        p.department.toLowerCase().includes(needle)
      );
    }
    return true;
  });

  const handleImport = async (dryRun: boolean) => {
    setBusyId("import");
    setImportMsg(null);
    try {
      const res = await fetch("/api/v1/pro-admin/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun }),
      });
      const json = await res.json();
      if (!res.ok) {
        setImportMsg(json?.error?.message || "Import failed");
      } else {
        setImportMsg(
          `${dryRun ? "Dry run" : "Import committed"}: ${json.created} created, ${json.updated} updated, ${json.unchanged} unchanged, ${json.conflicts.length} conflicts (0 auto-published).`
        );
        if (!dryRun) {
          const fresh = await fetch("/api/v1/pro-admin/profiles").then((r) => r.json());
          if (fresh.items) setProfiles(fresh.items);
        }
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateDraft = async (p: ProfileRow) => {
    setBusyId(p.id);
    setImportMsg(null);
    try {
      const res = await fetch("/api/v1/pro-admin/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: p.id, headcountTarget: 1 }),
      });
      const json = await res.json();
      if (!res.ok) {
        setImportMsg(json?.error?.message || "Could not create draft.");
      } else {
        router.push("/pro-admin/jobs");
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveConflict = async (profileId: string, strategy: "accept_incoming" | "keep_local") => {
    setBusyId(profileId);
    try {
      await fetch("/api/v1/pro-admin/profiles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId, action: "resolve_conflict", strategy }),
      });
      const fresh = await fetch("/api/v1/pro-admin/profiles").then((r) => r.json());
      if (fresh.items) setProfiles(fresh.items);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">QFL Recruitment Catalogue ({profiles.length} profiles)</h1>
          <p className="mt-1 text-sm text-slate-600">
            56 employment/expatriate templates, 7 proposed POS interest profiles, and 1 internal contracted service brief (QFL-057).
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowUploadModal(true)}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 text-xs font-semibold text-white hover:bg-orange-700"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Upload JD PDF
            </button>
            <button
              type="button"
              disabled={busyId === "import"}
              onClick={() => handleImport(true)}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Dry-run 64-pack import
            </button>
            <button
              type="button"
              disabled={busyId === "import"}
              onClick={() => handleImport(false)}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#0b1117] px-3.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Re-sync pack
            </button>
          </div>
        )}
      </div>

      {importMsg && (
        <div role="status" className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-950">
          {importMsg}
        </div>
      )}

      {/* Filter Bar */}
      <div className="grid gap-3 sm:grid-cols-4 rounded-xl border border-slate-200 bg-white p-4">
        <div className="sm:col-span-2 relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by QFL ID, title or department..."
            className="min-h-[40px] w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm"
          />
        </div>
        <select
          value={batchFilter}
          onChange={(e) => setBatchFilter(e.target.value)}
          className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
        >
          <option value="">All batches ({availableBatches.length})</option>
          {availableBatches.map(([b, label]) => (
            <option key={b} value={String(b)}>
              {b >= 8 ? `Batch 0${b} — ${label}` : `Batch 0${b}`}
            </option>
          ))}
        </select>
        <select
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm"
        >
          <option value="">All classifications</option>
          <option value="employment">Employment (54)</option>
          <option value="expatriate">Expatriate assignment (2)</option>
          <option value="pos_interest">Proposed POS interest (7)</option>
          <option value="contracted_service">Contracted service (1)</option>
        </select>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">ID / Pages</th>
                <th className="px-4 py-3">Profile Title</th>
                <th className="px-4 py-3">Classification</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Indicative Range</th>
                {canEdit && <th className="px-4 py-3 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className="font-mono text-xs font-bold text-slate-800">{p.sourceId}</span>
                    <span className="block text-[11px] text-slate-500">
                      B0{p.batch} · pp. {p.sourcePages}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">{p.title}</p>
                    {p.reviewStatus === "conflict_pending" && (
                      <div className="mt-1.5 flex items-center gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>Merge conflict pending</span>
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleResolveConflict(p.id, "accept_incoming")}
                              className="underline font-semibold"
                            >
                              Accept incoming
                            </button>
                            <button
                              type="button"
                              onClick={() => handleResolveConflict(p.id, "keep_local")}
                              className="underline font-semibold"
                            >
                              Keep local
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        p.classification === "pos_interest"
                          ? "bg-amber-100 text-amber-900"
                          : p.classification === "expatriate"
                            ? "bg-indigo-100 text-indigo-900"
                            : p.classification === "contracted_service"
                              ? "bg-slate-200 text-slate-800"
                              : "bg-teal-50 text-teal-800"
                      }`}
                    >
                      {p.classification === "contracted_service" && <Shield className="h-3 w-3" />}
                      {p.classification.replace("_", " ")}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {p.department}
                    <span className="block text-slate-400">{p.productLine}</span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700 max-w-[220px] truncate tabular-nums">
                    {p.structuredJd.compensationText}
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {p.classification === "contracted_service" ? (
                        <span className="text-xs font-medium text-slate-500">Procurement only</span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === p.id}
                          onClick={() => handleCreateDraft(p)}
                          className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-orange-600 px-3 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-60"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          {p.classification === "pos_interest" ? "Draft interest" : "Create requisition"}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showUploadModal && (
        <CataloguePdfUploadModal
          onClose={() => setShowUploadModal(false)}
          onSaved={async () => {
            const fresh = await fetch("/api/v1/pro-admin/profiles").then((r) => r.json());
            if (fresh.items) setProfiles(fresh.items);
            setImportMsg("New Job Description PDF profile added to the Catalogue.");
          }}
        />
      )}
    </div>
  );
}

