"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, AlertCircle } from "lucide-react";

const SHOW_DEMO_QUICK_FILL = process.env.NODE_ENV !== "production";

const DEMO_ACCOUNTS = SHOW_DEMO_QUICK_FILL
  ? [
      { label: "Admin", email: "admin@quantumforgelabs.com", pass: "QflAdmin2026!" },
      { label: "Recruiter", email: "recruiter@quantumforgelabs.com", pass: "QflRecruit2026!" },
      { label: "Hiring Manager", email: "hiring@quantumforgelabs.com", pass: "QflHiring2026!" },
      { label: "Reviewer (No CV)", email: "reviewer@quantumforgelabs.com", pass: "QflReview2026!" },
    ]
  : [];

export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState(SHOW_DEMO_QUICK_FILL ? "admin@quantumforgelabs.com" : "");
  const [password, setPassword] = useState(SHOW_DEMO_QUICK_FILL ? "QflAdmin2026!" : "");
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaCode, setMfaCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          ...(mfaRequired && mfaCode.trim() ? { mfaCode: mfaCode.trim() } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.error?.message || "Sign-in failed.");
        return;
      }
      if (json.mfaRequired) {
        setMfaRequired(true);
        return;
      }
      router.push("/admin");
      router.refresh();
    } catch {
      setError("Network error while signing in.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main id="main-content" className="staff-login">
      <aside>
        <Link href="/"><img src="/brand/lockup.png" width="218" alt="Quantum Forge Labs careers"/></Link>
        <p className="eyebrow">Recruitment workspace</p>
      </aside>
      <div className="login-content">
        <Link href="/" className="lg:hidden"><img src="/brand/wordmark.png" width="180" alt="Quantum Forge Labs careers"/></Link>
        <h1>Staff sign-in</h1>
        <p className="mt-2 text-slate-600">Access the QFL recruitment workspace.</p>

        {error && (
          <div role="alert" className="mt-5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="staff-email" className="block text-sm font-semibold text-slate-800">
              Staff email
            </label>
            <input
              id="staff-email"
              autoComplete="username"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
          </div>
          <div>
            <label htmlFor="staff-password" className="block text-sm font-semibold text-slate-800">
              Password
            </label>
            <input
              id="staff-password"
              autoComplete="current-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
          </div>
          {mfaRequired && (
            <div>
              <label htmlFor="staff-mfa" className="block text-sm font-semibold text-slate-800">
                6-digit MFA verification code
              </label>
              <input
                id="staff-mfa"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                placeholder="Enter 6-digit code sent to your email"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="mt-1 min-h-[44px] w-full rounded-lg border border-orange-400 px-3 font-mono text-sm tracking-widest focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              />
            </div>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#ff651f] px-4 text-sm font-semibold text-black hover:bg-orange-400 disabled:opacity-60"
          >
            <ArrowRight size={18} aria-hidden="true"/>
            {loading ? "Signing in…" : "Sign in to workspace"}
          </button>
        </form>

        {SHOW_DEMO_QUICK_FILL && (
          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Local Prototype Accounts (Quick Fill)
            </p>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword(acc.pass);
                  }}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:border-orange-300 hover:text-orange-700"
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5 text-center">
          <Link href="/" className="text-xs font-medium text-slate-500 hover:text-slate-900">
            ← Return to public QFL Careers portal
          </Link>
        </div>
      </div>
    </main>
  );
}
