"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileText, Loader2, Sparkles, Upload, X } from "lucide-react";
import type { ExtractedCatalogueProfile } from "@/services/catalogue-pdf-service";

export function CataloguePdfUploadModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const router = useRouter();
  const [step, setStep] = useState<"upload" | "review">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [methodLabel, setMethodLabel] = useState<string>("");
  const [createDraft, setCreateDraft] = useState(true);
  const [headcount, setHeadcount] = useState(1);

  // Editable extracted fields
  const [title, setTitle] = useState("");
  const [department, setDepartment] = useState("");
  const [productLine, setProductLine] = useState("Shared Operations");
  const [classification, setClassification] = useState<"employment" | "expatriate" | "pos_interest">("employment");
  const [location, setLocation] = useState("On-site at QFL's Enugu office and factory");
  const [workArrangement, setWorkArrangement] = useState<"on_site" | "hybrid" | "remote">("on_site");
  const [reportsTo, setReportsTo] = useState("");
  const [compensationText, setCompensationText] = useState("");
  const [salaryCurrency, setSalaryCurrency] = useState<"NGN" | "USD">("NGN");
  const [salaryMin, setSalaryMin] = useState<string>("");
  const [salaryMax, setSalaryMax] = useState<string>("");
  const [overview, setOverview] = useState("");
  const [responsibilitiesText, setResponsibilitiesText] = useState("");
  const [qualificationsText, setQualificationsText] = useState("");
  const [preferredText, setPreferredText] = useState("");
  const [performanceText, setPerformanceText] = useState("");
  const [evidencePrompt, setEvidencePrompt] = useState("");
  const [relocationPolicy, setRelocationPolicy] = useState("");

  const handleParse = async () => {
    if (!file) return;
    setParsing(true);
    setError(null);
    setWarnings([]);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/v1/pro-admin/catalogue/upload-pdf", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to parse Job Description PDF.");

      const p: ExtractedCatalogueProfile = json.profile;
      setTitle(p.title || "");
      setDepartment(p.department || "");
      setProductLine(p.productLine || "Shared Operations");
      setClassification(p.classification || "employment");
      setLocation(p.location || "On-site at QFL's Enugu office and factory");
      setWorkArrangement(p.workArrangement || "on_site");
      setReportsTo(p.reportsTo || "Head of Department");
      setCompensationText(p.structuredJd.compensationText || "");
      setSalaryCurrency(p.structuredJd.salaryCurrency || "NGN");
      setSalaryMin(p.structuredJd.salaryMin ? String(p.structuredJd.salaryMin) : "");
      setSalaryMax(p.structuredJd.salaryMax ? String(p.structuredJd.salaryMax) : "");
      setOverview(p.structuredJd.overview || "");
      setResponsibilitiesText(
        (p.structuredJd.responsibilities || [])
          .flatMap((sec) => sec.items)
          .join("\n")
      );
      setQualificationsText((p.structuredJd.requiredQualifications || []).join("\n"));
      setPreferredText((p.structuredJd.preferredExperience || []).join("\n"));
      setPerformanceText(
        (p.structuredJd.performanceMeasures || [])
          .map((m) => `${m.metric}: ${m.description}`)
          .join("\n")
      );
      setEvidencePrompt(p.structuredJd.evidencePrompt || "");
      setRelocationPolicy(p.structuredJd.relocationPolicy || "");
      setWarnings(json.warnings || []);
      setMethodLabel(
        json.extractionMethod === "gpt-6.1-terra"
          ? `Extracted with 6.1 Terra (${json.pageCount} page${json.pageCount === 1 ? "" : "s"})`
          : `Extracted with deterministic JD parser (${json.pageCount} page${json.pageCount === 1 ? "" : "s"})`
      );
      setStep("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not parse PDF.");
    } finally {
      setParsing(false);
    }
  };

  const handleCommit = async () => {
    setSaving(true);
    setError(null);
    try {
      const respItems = responsibilitiesText
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      const qualItems = qualificationsText
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      const prefItems = preferredText
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
      const perfItems = performanceText
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length >= 2)
        .map((line, i) => {
          const idx = line.indexOf(":");
          if (idx > 1 && idx < 80) {
            return { metric: line.slice(0, idx).trim(), description: line.slice(idx + 1).trim() };
          }
          return { metric: `KPI ${i + 1}`, description: line };
        });

      const payload: ExtractedCatalogueProfile = {
        title: title.trim(),
        department: department.trim(),
        productLine: productLine.trim() || "Shared Operations",
        classification,
        location: location.trim(),
        workPattern:
          workArrangement === "on_site"
            ? "Enugu-based, in person"
            : workArrangement === "hybrid"
            ? "Hybrid (Enugu)"
            : "Remote",
        workArrangement,
        reportsTo: reportsTo.trim() || "Head of Department",
        engagement:
          classification === "expatriate"
            ? "Expatriate assignment"
            : classification === "pos_interest"
            ? "Proposed direct role"
            : "Direct employment",
        structuredJd: {
          overview: overview.trim(),
          responsibilities: [
            {
              section: "Key Responsibilities",
              items: respItems.length > 0 ? respItems : ["Execute core role deliverables."],
            },
          ],
          requiredQualifications:
            qualItems.length > 0 ? qualItems : ["Relevant domain experience matching role requirements."],
          preferredExperience: prefItems,
          evidencePrompt:
            evidencePrompt.trim() ||
            `Describe a concrete, verifiable outcome you achieved relevant to ${title.trim()}.`,
          performanceMeasures: perfItems,
          compensationText: compensationText.trim() || "Competitive compensation package",
          salaryMin: salaryMin.trim() ? Math.round(Number(salaryMin)) : null,
          salaryMax: salaryMax.trim() ? Math.round(Number(salaryMax)) : null,
          salaryCurrency,
          salaryPeriod: "monthly",
          salaryBasis: "gross",
          salaryNegotiable: true,
          salaryProvisional: classification === "pos_interest",
          relocationPolicy:
            relocationPolicy.trim() || "Relocation support considered for qualified hires.",
          expatriateTerms: classification === "expatriate" ? "Subject to expatriate approval." : null,
        },
      };

      const res = await fetch("/api/v1/pro-admin/catalogue/upload-pdf", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: payload,
          sourceFilename: file?.name,
          createDraftRequisition: createDraft,
          headcountTarget: headcount,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to save profile to catalogue.");

      await onSaved();
      if (createDraft) {
        router.push("/pro-admin/jobs");
      } else {
        onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 bg-[#14171a] px-6 py-4 text-white">
          <div>
            <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-orange-400">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Catalogue PDF Importer · 6.1 Terra</span>
            </div>
            <h2 className="mt-1 text-lg font-bold">
              {step === "upload" ? "Upload Job Description PDF" : "Review & Edit Extracted Profile"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Close PDF uploader"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-900">
              {error}
            </div>
          )}

          {warnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 space-y-1">
              {warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          )}

          {step === "upload" ? (
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Upload a PDF job description (up to 4 MB). AEGIS validates the PDF inside an isolated sandbox, extracts its text, and maps all responsibilities, qualifications, compensation, and KPIs into our QFL Catalogue template using <strong>6.1 Terra</strong> (with deterministic fallback). Nothing is auto-published.
              </p>

              <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-10 text-center cursor-pointer hover:border-orange-400 hover:bg-orange-50/30 transition-colors">
                <Upload className="h-8 w-8 text-orange-600 mb-2" />
                <span className="text-sm font-semibold text-slate-900">
                  {file ? file.name : "Click to select a Job Description PDF"}
                </span>
                <span className="mt-1 text-xs text-slate-500">
                  PDF only · Max 4 MB · Validated &amp; parsed in isolated sandbox
                </span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    setFile(picked);
                    setError(null);
                  }}
                />
              </label>

              {file && (
                <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs">
                  <div className="flex items-center gap-2 font-medium text-slate-800">
                    <FileText className="h-4 w-4 text-orange-600" />
                    <span>{file.name}</span>
                    <span className="font-mono text-slate-500">
                      ({(file.size / 1024).toFixed(1)} KB)
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={parsing}
                    onClick={() => void handleParse()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
                  >
                    {parsing ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Extracting with 6.1 Terra…
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        Extract JD Fields
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {methodLabel && (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {methodLabel}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Role Title *</label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Department *</label>
                  <input
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Product Line</label>
                  <input
                    value={productLine}
                    onChange={(e) => setProductLine(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Classification</label>
                  <select
                    value={classification}
                    onChange={(e) => setClassification(e.target.value as typeof classification)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="employment">Direct Employment</option>
                    <option value="expatriate">Expatriate Assignment</option>
                    <option value="pos_interest">Proposed POS Interest</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Reports To</label>
                  <input
                    value={reportsTo}
                    onChange={(e) => setReportsTo(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Location &amp; Arrangement</label>
                  <div className="mt-1 flex gap-2">
                    <input
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                    <select
                      value={workArrangement}
                      onChange={(e) => setWorkArrangement(e.target.value as typeof workArrangement)}
                      className="rounded-lg border border-slate-300 bg-white px-2 text-xs"
                    >
                      <option value="on_site">On-site</option>
                      <option value="hybrid">Hybrid</option>
                      <option value="remote">Remote</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-4">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Compensation Summary</label>
                  <input
                    value={compensationText}
                    onChange={(e) => setCompensationText(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Currency</label>
                  <select
                    value={salaryCurrency}
                    onChange={(e) => setSalaryCurrency(e.target.value as "NGN" | "USD")}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="NGN">NGN (₦)</option>
                    <option value="USD">USD ($)</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500">Min</label>
                    <input
                      type="number"
                      value={salaryMin}
                      onChange={(e) => setSalaryMin(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500">Max</label>
                    <input
                      type="number"
                      value={salaryMax}
                      onChange={(e) => setSalaryMax(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500">Role Overview *</label>
                <textarea
                  rows={3}
                  value={overview}
                  onChange={(e) => setOverview(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500">
                  Key Responsibilities (one per line) *
                </label>
                <textarea
                  rows={5}
                  value={responsibilitiesText}
                  onChange={(e) => setResponsibilitiesText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs leading-relaxed"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">
                    Required Qualifications (one per line) *
                  </label>
                  <textarea
                    rows={4}
                    value={qualificationsText}
                    onChange={(e) => setQualificationsText(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs leading-relaxed"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500">
                    Preferred Experience (one per line)
                  </label>
                  <textarea
                    rows={4}
                    value={preferredText}
                    onChange={(e) => setPreferredText(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs leading-relaxed"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500">
                  How Performance Is Measured (Metric: Description, one per line)
                </label>
                <textarea
                  rows={3}
                  value={performanceText}
                  onChange={(e) => setPerformanceText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500">
                  Role-Specific Screening Evidence Question
                </label>
                <textarea
                  rows={2}
                  value={evidencePrompt}
                  onChange={(e) => setEvidencePrompt(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs leading-relaxed"
                />
              </div>

              {/* Automatic Requisition + Rubric Option */}
              <div className="rounded-xl border border-orange-200 bg-orange-50/60 p-4 space-y-2">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createDraft}
                    onChange={(e) => setCreateDraft(e.target.checked)}
                  />
                  Automatically create Draft Requisition, Screening Question &amp; AI Rubric (ready to edit before publishing)
                </label>
                {createDraft && (
                  <div className="flex items-center gap-2 pl-5 text-xs text-slate-700">
                    <span>Approved headcount target:</span>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={headcount}
                      onChange={(e) => setHeadcount(Math.max(1, Number(e.target.value || 1)))}
                      className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
          <button
            type="button"
            onClick={step === "review" ? () => setStep("upload") : onClose}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            {step === "review" ? "← Upload another PDF" : "Cancel"}
          </button>

          {step === "review" && (
            <button
              type="button"
              disabled={saving || !title.trim() || !overview.trim()}
              onClick={() => void handleCommit()}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving…
                </>
              ) : createDraft ? (
                "Save to Catalogue & Open Draft Requisition →"
              ) : (
                "Save Profile to Catalogue"
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
