"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Fingerprint,
  Laptop,
  LogOut,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import { enrollAdditionalPasskey, staffFetch } from "@/lib/passkey-client";
import type { ProfilePasskeyDto, ProfileSessionDto, StaffProfileDto } from "@/services/profile-service";

function formatWat(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Lagos",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d) + " WAT"
  );
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function ProfileClient({ initial }: { initial: StaffProfileDto }) {
  const router = useRouter();
  const [profile, setProfile] = useState<StaffProfileDto>(initial);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(initial.user.name);
  const [savingName, setSavingName] = useState(false);

  const [addingPasskey, setAddingPasskey] = useState(false);
  const [newPasskeyLabel, setNewPasskeyLabel] = useState("");
  const [renamingKeyId, setRenamingKeyId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const clearFeedback = () => {
    setStatusMessage(null);
    setErrorMessage(null);
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const trimmed = nameInput.trim();
    if (trimmed.length < 2) {
      setErrorMessage("Display name must be at least 2 characters.");
      return;
    }
    setSavingName(true);
    try {
      const res = await fetch("/api/v1/pro-admin/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to update name.");
      setProfile((prev) => ({
        ...prev,
        user: { ...prev.user, name: json.name, updatedAt: json.updatedAt },
      }));
      setEditingName(false);
      setStatusMessage("Display name updated.");
      router.refresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to update profile.");
    } finally {
      setSavingName(false);
    }
  };

  const handleAddPasskey = async () => {
    clearFeedback();
    setAddingPasskey(true);
    try {
      const res = (await enrollAdditionalPasskey(newPasskeyLabel)) as {
        passkey?: ProfilePasskeyDto;
      };
      if (res.passkey) {
        setProfile((prev) => ({
          ...prev,
          passkeys: [res.passkey!, ...prev.passkeys],
        }));
      }
      setNewPasskeyLabel("");
      setStatusMessage("New passkey added to your account.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not add passkey.");
    } finally {
      setAddingPasskey(false);
    }
  };

  const handleRenamePasskey = async (keyId: string) => {
    clearFeedback();
    const trimmed = renameValue.trim();
    if (!trimmed) return;
    setBusyId(keyId);
    try {
      const res = await fetch(`/api/v1/pro-admin/profile/passkeys/${encodeURIComponent(keyId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: trimmed }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to rename passkey.");
      setProfile((prev) => ({
        ...prev,
        passkeys: prev.passkeys.map((p) => (p.id === keyId ? { ...p, label: trimmed } : p)),
      }));
      setRenamingKeyId(null);
      setStatusMessage("Passkey label updated.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not rename passkey.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokePasskey = async (key: ProfilePasskeyDto) => {
    clearFeedback();
    setBusyId(key.id);
    try {
      const res = await staffFetch(`/api/v1/pro-admin/profile/passkeys/${encodeURIComponent(key.id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || "Failed to revoke passkey.");
      setProfile((prev) => ({
        ...prev,
        passkeys: prev.passkeys.filter((p) => p.id !== key.id),
        activeSessions: prev.activeSessions.filter((s) => s.passkeyId !== key.id),
      }));
      setStatusMessage(`Revoked passkey "${key.label}" and ended its sessions.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not revoke passkey.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeSession = async (sess: ProfileSessionDto) => {
    clearFeedback();
    setBusyId(sess.id);
    try {
      const res = await fetch(`/api/v1/pro-admin/auth/sessions?sessionId=${encodeURIComponent(sess.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to end session.");
      if (sess.isCurrent) {
        router.replace("/pro-admin/login");
        router.refresh();
        return;
      }
      setProfile((prev) => ({
        ...prev,
        activeSessions: prev.activeSessions.filter((s) => s.id !== sess.id),
      }));
      setStatusMessage("Session signed out.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not end session.");
    } finally {
      setBusyId(null);
    }
  };

  const handleSignOutCurrent = async () => {
    clearFeedback();
    const res = await fetch("/api/v1/pro-admin/auth/logout", { method: "POST" });
    if (res.ok) {
      router.replace("/pro-admin/login");
      router.refresh();
    } else {
      setErrorMessage("Sign-out failed. Please try again.");
    }
  };

  const handleSignOutAll = async () => {
    clearFeedback();
    const res = await fetch("/api/v1/pro-admin/auth/sessions?all=true", { method: "DELETE" });
    if (res.ok) {
      router.replace("/pro-admin/login");
      router.refresh();
    } else {
      setErrorMessage("Could not sign out all devices.");
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <p className="font-mono text-xs uppercase tracking-wider text-slate-500">Account & Security</p>
        <h1 className="text-2xl font-semibold text-slate-900 mt-1">My Profile</h1>
        <p className="text-sm text-slate-600">
          Manage your account details, phishing-resistant passkeys, and active workspace sessions.
        </p>
      </div>

      {statusMessage && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
        >
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-900"
        >
          {errorMessage}
        </div>
      )}

      {/* 1. Account Info Card */}
      <section className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-slate-900 font-mono text-sm font-bold text-white">
              {getInitials(profile.user.name)}
            </span>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Account Info</h2>
              <p className="text-xs text-slate-500">Your staff workspace identity & permissions</p>
            </div>
          </div>

          {!editingName && (
            <button
              type="button"
              onClick={() => {
                setNameInput(profile.user.name);
                setEditingName(true);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Edit Profile
            </button>
          )}
        </div>

        {editingName && (
          <form onSubmit={handleSaveName} className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 p-3">
            <label htmlFor="profile-display-name" className="sr-only">
              Display Name
            </label>
            <input
              id="profile-display-name"
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              maxLength={120}
              className="h-9 flex-1 min-w-[200px] rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900"
              placeholder="Your full name"
            />
            <button
              type="submit"
              disabled={savingName}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-orange-600 px-3 text-xs font-semibold text-slate-950 hover:bg-orange-500 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {savingName ? "Saving..." : "Save"}
            </button>
            <button
              type="button"
              onClick={() => setEditingName(false)}
              className="inline-flex h-9 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Cancel
            </button>
          </form>
        )}

        <dl className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 text-sm">
          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">Name</dt>
            <dd className="mt-0.5 font-medium text-slate-900">{profile.user.name}</dd>
          </div>
          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">Email</dt>
            <dd className="mt-0.5 font-medium text-slate-900 break-all">{profile.user.email}</dd>
          </div>
          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">Role</dt>
            <dd className="mt-0.5 font-mono text-xs font-semibold uppercase text-slate-900">
              {profile.user.role.replace("_", " ")}
            </dd>
          </div>
          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">Status</dt>
            <dd className="mt-0.5 font-mono text-xs font-semibold text-emerald-700">
              {profile.user.isActive ? "ACTIVE" : "DISABLED"}
            </dd>
          </div>
          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">MFA Protection</dt>
            <dd className="mt-0.5 font-mono text-xs font-semibold text-emerald-700">
              Passkey Required · {profile.passkeys.length} enrolled
            </dd>
          </div>
          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">Last Login</dt>
            <dd className="mt-0.5 text-xs text-slate-700">{formatWat(profile.user.lastLoginAt)}</dd>
          </div>
          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">Member Since</dt>
            <dd className="mt-0.5 text-xs text-slate-700">{formatWat(profile.user.createdAt)}</dd>
          </div>
          <div>
            <dt className="font-mono text-[11px] uppercase tracking-wider text-slate-500">Profile Updated</dt>
            <dd className="mt-0.5 text-xs text-slate-700">{formatWat(profile.user.updatedAt)}</dd>
          </div>
        </dl>

        <div className="mt-5 border-t border-slate-100 pt-4">
          <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500">Permissions</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {profile.permissions.map((perm) => (
              <span
                key={perm}
                className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700"
              >
                {perm}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 2. Authentication Posture */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Phishing-Resistant Passkey Sign-In</h2>
            <p className="text-xs text-slate-600">
              This workspace uses passkey-only authentication after onboarding. Adding, revoking, or resetting security keys requires passkey verification.
            </p>
          </div>
        </div>
        {profile.user.recoveryCodesRemaining !== null && (
          <span className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-700">
            Offline recovery codes left: <strong>{profile.user.recoveryCodesRemaining}</strong>
          </span>
        )}
      </section>

      {/* 3. Passkeys Management Card */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-800">
              <Fingerprint className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900">Passkeys</h2>
                <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800">
                  {profile.passkeys.length} enrolled
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                Sign in with Touch ID, Face ID, Windows Hello, or a hardware security key. Register a backup passkey on another device to avoid lockouts.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newPasskeyLabel}
              onChange={(e) => setNewPasskeyLabel(e.target.value)}
              maxLength={64}
              placeholder="Optional label (e.g. Work YubiKey)"
              aria-label="New passkey label"
              className="h-9 w-48 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-900"
            />
            <button
              type="button"
              onClick={handleAddPasskey}
              disabled={addingPasskey || profile.passkeys.length >= 10}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {addingPasskey ? "Verifying..." : "Add another passkey"}
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          {profile.passkeys.map((key) => {
            const cannotRevoke = profile.passkeys.length <= 1 || key.isCurrentSessionKey;
            const revokeReason =
              profile.passkeys.length <= 1
                ? "At least one passkey must remain enrolled"
                : key.isCurrentSessionKey
                  ? "Cannot revoke the passkey backing your active session"
                  : "Revoke passkey";

            return (
              <div
                key={key.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50/70 px-4 py-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Laptop className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                    {renamingKeyId === key.id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          maxLength={64}
                          aria-label="Passkey label"
                          className="h-7 rounded border border-slate-300 bg-white px-2 text-xs text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRenamePasskey(key.id)}
                          disabled={busyId === key.id}
                          className="rounded bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingKeyId(null)}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="text-sm font-semibold text-slate-900">{key.label}</span>
                        <button
                          type="button"
                          aria-label={`Rename ${key.label}`}
                          onClick={() => {
                            setRenamingKeyId(key.id);
                            setRenameValue(key.label);
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </>
                    )}
                    {key.isCurrentSessionKey && (
                      <span className="rounded bg-orange-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-orange-800">
                        Current session key
                      </span>
                    )}
                    {key.transports.map((t) => (
                      <span
                        key={t}
                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500 font-mono">
                    Added {formatWat(key.createdAt)} · Last used {formatWat(key.lastUsedAt)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleRevokePasskey(key)}
                  disabled={cannotRevoke || busyId === key.id}
                  title={revokeReason}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Revoke
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Active Sessions Card */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <UserIcon className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Active Sessions</h2>
              <p className="text-xs text-slate-500">
                Sessions expire after 1 hour unless refreshed from the top-bar timer (24 hours maximum).
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-slate-600">
            {profile.activeSessions.length} active
          </span>
        </div>

        <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
          {profile.activeSessions.map((sess) => (
            <div key={sess.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{sess.deviceLabel}</span>
                  {sess.isCurrent && (
                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                      This browser
                    </span>
                  )}
                  {sess.stepupElevated && (
                    <span className="rounded bg-orange-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-orange-800">
                      Step-Up elevated
                    </span>
                  )}
                </div>
                <p className="font-mono text-[11px] text-slate-500">
                  IP {sess.ipAddress || "unknown"} · Key: {sess.passkeyLabel} · Last active {formatWat(sess.lastActiveAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRevokeSession(sess)}
                disabled={busyId === sess.id}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {sess.isCurrent ? "Sign out" : "Revoke"}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* 5. Sign Out Card */}
      <section className="rounded-lg border border-red-200 bg-red-50/40 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-red-900">Sign Out</h2>
          <p className="text-xs text-red-800/80">End your current session or revoke all active sessions across devices.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSignOutAll}
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 text-xs font-semibold text-red-800 hover:bg-red-50"
          >
            Sign out all devices
          </button>
          <button
            type="button"
            onClick={handleSignOutCurrent}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-red-600 px-3.5 text-xs font-semibold text-white hover:bg-red-700"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </section>
    </div>
  );
}
