"use client";

import { staffFetch } from "@/lib/passkey-client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserPlus, Shield, Trash2, Sliders } from "lucide-react";

interface StaffRow {
  id: string;
  email: string;
  name: string;
  role: string;
  canPublish: boolean;
  canDecide: boolean;
  canExport: boolean;
  canViewCv: boolean;
  canApproveRubric: boolean;
  allRequisitionsAccess: boolean;
  isActive: boolean;
  passkeyCreatedAt: string | null;
}

interface AssignmentRow {
  id: string;
  userId: string;
  requisitionId: string;
  accessLevel: string;
  canViewCv: boolean;
}

interface SettingRow {
  key: string;
  value: unknown;
}

interface PrivacyRow {
  id: string;
  requesterEmail: string;
  type: string;
  status: string;
  applicationRef: string | null;
  verifiedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

interface ReqOption {
  id: string;
  reference: string;
  title: string;
}

export function SettingsClient({
  isAdmin,
  currentUserId,
  staff,
  assignments,
  settings,
  privacyRequests,
  requisitions,
}: {
  isAdmin: boolean;
  currentUserId: string;
  staff: StaffRow[];
  assignments: AssignmentRow[];
  settings: SettingRow[];
  privacyRequests: PrivacyRow[];
  requisitions: ReqOption[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);

  // Invite Staff Form
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [handoff, setHandoff] = useState<{ email: string; temporaryPassword: string; invitation?: { status: string; message: string } } | null>(null);
  const [role, setRole] = useState<"admin" | "recruiter" | "hiring_manager" | "reviewer">("reviewer");
  const [canPublish, setCanPublish] = useState(false);
  const [canDecide, setCanDecide] = useState(false);
  const [canExport, setCanExport] = useState(false);
  const [canViewCv, setCanViewCv] = useState(true);
  const [allReqAccess, setAllReqAccess] = useState(false);

  // Requisition Assignment Form
  const [assignUserId, setAssignUserId] = useState(staff[0]?.id || "");
  const [assignReqId, setAssignReqId] = useState(requisitions[0]?.id || "");
  const [assignLevel, setAssignLevel] = useState<"owner" | "recruiter" | "hiring_manager" | "reviewer">("reviewer");
  const [assignCv, setAssignCv] = useState(true);

  // System settings (primitives matching worker-service.ts & jobs-service.ts)
  const vendorSetting = settings.find((s) => s.key === "vendor_brief_public_enabled");
  const budgetSetting = settings.find((s) => s.key === "ai_monthly_budget_cents");
  const [vendorBriefPublic, setVendorBriefPublic] = useState(vendorSetting?.value === true);
  const [aiBudgetUsd, setAiBudgetUsd] = useState(
    String(Math.round(Number(budgetSetting?.value ?? 50000) / 100))
  );

  const postOps = async (payload: Record<string, unknown>, okMsg: string) => {
    setBusy(true);
    setBanner(null);
    try {
      const res = await staffFetch("/api/v1/pro-admin/ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || "Operation failed.");
      if (data.temporaryPassword) {
        setHandoff({ email: data.email, temporaryPassword: data.temporaryPassword, invitation: data.invitation });
        if (payload.action === "invite_staff") { setName(""); setEmail(""); }
      }
      const status = data.invitation?.status;
      setBanner({
        tone: status === "suppressed" || status === "retrying" ? "err" : status === "local" || status === "queued" ? "info" : "ok",
        text: data.invitation ? `${okMsg} ${data.invitation.message}` : okMsg,
      });
      router.refresh();
    } catch (e) {
      setBanner({ tone: "err", text: e instanceof Error ? e.message : "Error saving changes." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Settings, RBAC &amp; NDPA Privacy</h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage staff roles, per-requisition scoping, operational feature toggles, and Nigeria Data Protection Act 2023 erasure requests.
        </p>
      </div>

      {!isAdmin && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          You are viewing in read-only mode. Only <strong>Admin</strong> staff can modify accounts, assignments, settings, or execute NDPA erasure.
        </div>
      )}

      {banner && (
        <div
          role={banner.tone === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            banner.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : banner.tone === "info" ? "border-amber-200 bg-amber-50 text-amber-900"
              : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {banner.text}
        </div>
      )}

      {handoff && (
        <dialog ref={node => { if (node && !node.open) node.showModal(); }} onClose={() => setHandoff(null)}
          aria-labelledby="handoff-title" className="m-auto w-[min(92%,450px)] rounded-lg p-6 backdrop:bg-black/55">
          <h2 id="handoff-title" className="text-xl font-semibold">Temporary password</h2>
          <p className="my-3 break-all font-medium">{handoff.email}</p>
          {handoff.invitation && (
            <p className={`mb-3 rounded p-3 text-sm ${handoff.invitation.status === "sent" ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
              {handoff.invitation.message}
            </p>
          )}
          <p className="text-sm text-slate-600">This single-use temporary password has been emailed to the staff member (expires in 24 hours). You can also copy it below as a backup — you won’t be able to view it again.</p>
          <code className="my-4 block select-all break-all border border-slate-300 bg-slate-50 p-3">{handoff.temporaryPassword}</code>
          <p className="mb-4 text-sm">You won’t be able to view it again.</p>
          <button className="min-h-11 w-full rounded-md bg-[#ff651f] font-semibold" onClick={() => setHandoff(null)}>Done</button>
        </dialog>
      )}

      {/* Staff Accounts & Permissions */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 flex items-center gap-2">
          <Shield className="h-4 w-4 text-orange-600" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">Staff Accounts ({staff.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Staff Member</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Capabilities</th>
                <th className="px-4 py-3">Scope</th>
                <th className="px-4 py-3">Status</th>
                {isAdmin && <th className="px-4 py-3 text-right">Session Control</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {staff.map((u) => {
                const reqCount = assignments.filter((a) => a.userId === u.id).length;
                return (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{u.name}</p>
                      <p className="text-slate-500">{u.email}</p>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-800">{u.role}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {[
                        u.canPublish && "Publish",
                        u.canDecide && "Decide",
                        u.canExport && "Export",
                        u.canViewCv && "CV",
                        u.canApproveRubric && "Rubric",
                      ]
                        .filter(Boolean)
                        .join(", ") || "Read-only"}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {u.allRequisitionsAccess ? "All requisitions" : `${reqCount} assigned`}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold ${
                          u.isActive ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"
                        }`}
                      >
                        {u.isActive ? "Active" : "Disabled"}
                      </span>
                      <p className="mt-1 text-slate-600">{u.passkeyCreatedAt ? "Passkey set" : "Setup pending"}</p>
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right">
                        {u.isActive && u.id !== currentUserId && (
                          <button type="button" disabled={busy} className="mr-3 min-h-10 font-semibold underline" onClick={() => {
                            if (window.confirm(`Have you verified ${u.name}’s identity through a trusted channel? Resetting access signs them out everywhere and removes their passkey and recovery codes.`)) {
                              void postOps({ action: "reset_staff", userId: u.id, identityVerified: true }, "Access reset for " + u.email);
                            }
                          }}>Reset access</button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void postOps(
                              { action: "toggle_staff_active", userId: u.id, isActive: !u.isActive },
                              u.isActive
                                ? `${u.name} disabled and active sessions revoked.`
                                : `${u.name} re-enabled.`
                            )
                          }
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          {u.isActive ? "Disable & Revoke" : "Re-enable"}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Invite & Assign Forms (Admin Only) */}
        {isAdmin && (
          <div className="border-t border-slate-200 p-5 grid gap-6 lg:grid-cols-2 bg-slate-50/50">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void postOps(
                  {
                    action: "invite_staff",
                    name,
                    email,
                    role,
                    canPublish,
                    canDecide,
                    canExport,
                    canViewCv,
                    allRequisitionsAccess: allReqAccess,
                  },
                  `Staff account created for ${email}.`
                );
              }}
              className="space-y-3"
            >
              <p className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <UserPlus className="h-4 w-4 text-orange-600" aria-hidden="true" />
                Add Staff Account
              </p>
              <p className="text-xs text-slate-600">We’ll generate a single-use password and email setup instructions to the new staff member.</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name"
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@wicrypt.com"
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                />
                <select
                  value={role}
                  onChange={(e) =>
                    setRole(e.target.value as "admin" | "recruiter" | "hiring_manager" | "reviewer")
                  }
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                >
                  <option value="reviewer">Reviewer</option>
                  <option value="hiring_manager">Hiring Manager</option>
                  <option value="recruiter">Recruiter</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-slate-700">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={canViewCv} onChange={(e) => setCanViewCv(e.target.checked)} />
                  View CV
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={canDecide} onChange={(e) => setCanDecide(e.target.checked)} />
                  Decide Stage
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={canPublish} onChange={(e) => setCanPublish(e.target.checked)} />
                  Publish
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={canExport} onChange={(e) => setCanExport(e.target.checked)} />
                  Export CSV
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={allReqAccess} onChange={(e) => setAllReqAccess(e.target.checked)} />
                  All Requisitions
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[38px] rounded-lg bg-[#0b1117] px-4 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Create Staff Account
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void postOps(
                  {
                    action: "assign_requisition",
                    userId: assignUserId,
                    requisitionId: assignReqId,
                    accessLevel: assignLevel,
                    canViewCv: assignCv,
                  },
                  "Requisition RBAC assignment saved."
                );
              }}
              className="space-y-3"
            >
              <p className="text-sm font-bold text-slate-900">Assign Staff to Requisition Scope</p>
              <div className="grid sm:grid-cols-2 gap-2">
                <select
                  value={assignUserId}
                  onChange={(e) => setAssignUserId(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                >
                  {staff.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
                </select>
                <select
                  value={assignReqId}
                  onChange={(e) => setAssignReqId(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                >
                  {requisitions.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.reference} — {r.title}
                    </option>
                  ))}
                </select>
                <select
                  value={assignLevel}
                  onChange={(e) =>
                    setAssignLevel(e.target.value as "owner" | "recruiter" | "hiring_manager" | "reviewer")
                  }
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                >
                  <option value="reviewer">Reviewer</option>
                  <option value="hiring_manager">Hiring Manager</option>
                  <option value="recruiter">Recruiter</option>
                  <option value="owner">Owner</option>
                </select>
                <label className="flex items-center gap-2 text-xs text-slate-700 px-2">
                  <input type="checkbox" checked={assignCv} onChange={(e) => setAssignCv(e.target.checked)} />
                  Allow CV download on this role
                </label>
              </div>
              <button
                type="submit"
                disabled={busy || !assignUserId || !assignReqId}
                className="min-h-[38px] rounded-lg bg-teal-700 px-4 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Save Assignment
              </button>
            </form>
          </div>
        )}
      </section>

      {/* Operational Settings */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">Operational Guardrails</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200 p-4 space-y-2">
            <p className="text-sm font-semibold text-slate-900">QFL-057 Vendor Brief Visibility</p>
            <p className="text-xs text-slate-600">
              Contracted services (Security Guard Services) remain internal by default and are always excluded from CV intake and JobPosting JSON-LD.
            </p>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 pt-1">
              <input
                type="checkbox"
                disabled={!isAdmin || busy}
                checked={vendorBriefPublic}
                onChange={(e) => {
                  setVendorBriefPublic(e.target.checked);
                  void postOps(
                    {
                      action: "update_setting",
                      key: "vendor_brief_public_enabled",
                      value: e.target.checked,
                    },
                    "Vendor brief setting updated."
                  );
                }}
              />
              Publish non-application vendor inquiry brief
            </label>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 space-y-2">
            <p className="text-sm font-semibold text-slate-900">Monthly AI Evaluation Budget Cap (USD)</p>
            <p className="text-xs text-slate-600">
              When monthly AI token spend reaches this cap, new applications remain visible for manual human review without interrupting intake.
            </p>
            <div className="flex items-center gap-2 pt-1">
              <input
                type="number"
                min={0}
                disabled={!isAdmin || busy}
                value={aiBudgetUsd}
                onChange={(e) => setAiBudgetUsd(e.target.value)}
                className="w-28 min-h-[36px] rounded-lg border border-slate-300 px-3 text-xs"
              />
              {isAdmin && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void postOps(
                      {
                        action: "update_setting",
                        key: "ai_monthly_budget_cents",
                        value: Math.max(0, Math.round(Number(aiBudgetUsd) * 100)),
                      },
                      "Monthly AI budget updated."
                    )
                  }
                  className="min-h-[36px] rounded-lg bg-[#0b1117] px-3 text-xs font-semibold text-white"
                >
                  Save Cap
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* NDPA 2023 Privacy Requests */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 flex items-center gap-2">
          <Trash2 className="h-4 w-4 text-red-600" aria-hidden="true" />
          <h2 className="text-base font-bold text-slate-900">NDPA 2023 Privacy &amp; Erasure Requests</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Requester Email</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Receipt Ref</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Submitted</th>
                {isAdmin && <th className="px-4 py-3 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {privacyRequests.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 6 : 5} className="px-5 py-8 text-center text-slate-500">
                    No privacy requests submitted yet.
                  </td>
                </tr>
              ) : (
                privacyRequests.map((pr) => (
                  <tr key={pr.id}>
                    <td className="px-4 py-3 font-mono text-slate-900">{pr.requesterEmail}</td>
                    <td className="px-4 py-3 capitalize font-semibold text-slate-800">
                      {pr.type.replace("_", " ")}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600">{pr.applicationRef || "All matching"}</td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                        {pr.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {new Date(pr.createdAt).toLocaleString("en-GB")}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right">
                        {pr.type === "deletion" && pr.status === "verified" && pr.verifiedAt ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              const target = pr.applicationRef ? `application ${pr.applicationRef}` : "all recruitment records";
                              if (!window.confirm(`Permanently erase ${target} for ${pr.requesterEmail}? This cannot be undone.`)) return;
                              void postOps(
                                {
                                  action: "execute_privacy_deletion",
                                  privacyRequestId: pr.id,
                                  reason: "Authorised NDPA 2023 erasure via Admin Settings",
                                },
                                "Authorised PII erasure executed and storage purge queued."
                              );
                            }}
                            className="rounded bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700"
                          >
                            Execute Erasure
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
