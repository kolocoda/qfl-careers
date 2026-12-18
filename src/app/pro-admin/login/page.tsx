"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Fingerprint, ArrowRight, KeyRound } from "lucide-react";
import { ThemeControl } from "@/components/ThemeControl";
import { staffAuth, verifyStaffPasskey } from "@/lib/passkey-client";

const steps = {
  login: ["Staff sign-in", "Use your passkey to access the recruitment workspace."],
  setup: ["Set up your account", "Enter your work email and the temporary password from your administrator. Existing staff setting up a first passkey can use their current password."],
  recovery: ["Recover access", "If you have a passkey, sign in with it. If you’ve lost it, ask another administrator to reset your access. Administrators with an offline recovery code can continue here."],
  verify: ["Check your inbox", "Enter the six-digit code sent to your work email. It expires in five minutes."],
  password: ["Choose a password", "Use at least 12 characters. Avoid common passwords and your email username."],
  register: ["Create your passkey", "Use your device lock, fingerprint, face or security key. You’ll need this passkey every time you sign in."],
  codes: ["Save your recovery codes", "Store these codes securely offline. Each works once with your password or email verification. You won’t see them again."],
  ready: ["Your passkey is ready", "Sign in with the passkey you just created to open the workspace."],
};
type Step = keyof typeof steps;
const primary = "flex w-full items-center justify-center gap-3 rounded-md bg-[#ff651f] px-4 min-h-[50px] text-[15px] font-semibold text-black hover:bg-orange-400 disabled:opacity-60";
const field = "block w-full rounded-md border border-slate-300 px-3 text-base font-normal mt-1.5";

export default function AdminLoginPage() {
  const [step, setStep] = useState<Step>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [recovery, setRecovery] = useState("");
  const [otp, setOtp] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    staffAuth({ action: "resume" }).then(data => {
      if (active && data.setupRequired) {
        setEmail(data.email);
        setStep(s => s === "login" ? (data.changePassword ? "password" : "register") : s);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  function move(next: Step) {
    setError(""); setPassword(""); setConfirm(""); setOtp(""); setRecovery(""); setCodes([]); setStep(next);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (step === "login" || step === "ready") {
        await verifyStaffPasskey("login");
        window.location.replace("/pro-admin");
      } else if (step === "setup" || step === "recovery" || step === "verify") {
        const result = await staffAuth({
          email: email.trim(), password: password || undefined,
          recoveryCode: recovery.trim().toLowerCase() || undefined, mfaCode: otp || undefined,
        }, "login");
        if (result.mfaRequired) setStep("verify");
        else move(result.changePassword ? "password" : "register");
      } else if (step === "password") {
        if (password !== confirm) throw new Error("The two passwords don’t match.");
        await staffAuth({ action: "password", password });
        move("register");
      } else if (step === "register") {
        const result = await verifyStaffPasskey("register");
        setCodes(result.recoveryCodes);
        setStep(result.recoveryCodes.length ? "codes" : "ready");
      } else move("ready");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to continue. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const login = step === "login" || step === "ready";
  const identify = step === "setup" || step === "recovery";
  return (
    <main id="main-content" data-staff-theme className="staff-login">
      <aside>
        <Link href="/"><img src="/brand/lockup-white.png" width="218" alt="Quantum Forge Labs careers"/></Link>
        <p className="eyebrow">Recruitment workspace</p>
      </aside>
      <div className="login-content">
        <div className="login-toolbar">
          <Link href="/" className="lg:hidden" aria-label="Quantum Forge Labs careers home">
            <img className="login-logo-light" src="/brand/wordmark.png" width="180" alt="" />
            <img className="login-logo-dark" src="/brand/lockup-white.png" width="180" alt="" />
          </Link>
          <ThemeControl />
        </div>
        <h1 aria-live="polite">{steps[step][0]}</h1>
        <p className="mt-3 text-slate-600 leading-relaxed">{steps[step][1]}</p>
        {["verify", "password", "register"].includes(step) && <p className="mt-2 text-sm font-semibold break-all">{email}</p>}
        {error && <p role="alert" className="my-4 border-l-2 border-red-600 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}
        <form onSubmit={submit} className="mt-7 space-y-4 text-sm font-semibold">
          {identify && <label className="block">Work email
            <input name="email" type="email" autoComplete="username" className={field} required value={email} onChange={e => setEmail(e.target.value)}/>
          </label>}
          {step === "recovery" && <label className="block">Admin recovery code
            <input type="password" autoComplete="off" className={field} required pattern="[A-Fa-f0-9]{32}" value={recovery} onChange={e => setRecovery(e.target.value.trim())}/>
          </label>}
          {(identify || step === "password") && <label className="block">
            {step === "password" ? "New password" : step === "recovery" ? "Password (leave blank to verify by email)" : "Temporary or current password"}
            <input type="password" autoComplete={step === "password" ? "new-password" : "current-password"} required={step !== "recovery"} minLength={step === "password" ? 12 : 6} maxLength={128} className={field} value={password} onChange={e => setPassword(e.target.value)}/>
          </label>}
          {step === "password" && <label className="block">Confirm new password
            <input type="password" autoComplete="new-password" required maxLength={128} className={field} value={confirm} onChange={e => setConfirm(e.target.value)}/>
          </label>}
          {step === "verify" && <label className="block">Verification code
            <input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required className={field + " tracking-widest"} value={otp} onChange={e => setOtp(e.target.value)}/>
          </label>}
          {step === "codes" && <div className="p-4 bg-slate-50 border border-slate-200">
            {codes.map(code => <code key={code} className="block select-all text-xs break-all leading-7">{code}</code>)}
          </div>}
          <button type="submit" disabled={busy} className={primary}>
            {login ? <Fingerprint size={21}/> : step === "register" ? <KeyRound size={18}/> : <ArrowRight size={18}/>}
            {busy ? "Please wait…" : login ? "Sign in with a passkey" : step === "register" ? "Create passkey" :
              step === "codes" ? "I’ve saved my codes" : step === "password" ? "Save password" : step === "verify" ? "Verify email" : "Continue"}
          </button>
        </form>
        <div className="mt-6 border-t border-slate-200 pt-3 text-sm">
          {step === "login" && <>
            <button disabled={busy} className="block min-h-11 font-semibold" onClick={() => move("setup")}>First sign-in or temporary password <span className="text-orange-700">→</span></button>
            <button disabled={busy} className="block min-h-11 text-slate-600 underline" onClick={() => move("recovery")}>Lost your passkey or forgot your password?</button>
          </>}
          {step !== "login" && step !== "codes" && <button disabled={busy} className="min-h-11 underline" onClick={() => move("login")}>Back to staff sign-in</button>}
          <Link href="/" className="mt-4 block text-xs text-slate-600">← Return to QFL Careers</Link>
        </div>
      </div>
    </main>
  );
}
