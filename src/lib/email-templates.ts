import { getAppOrigin } from "./env";
import { maskSecretTokensInText } from "./crypto";
import { redactString } from "./security/logger";
import { EMAIL_VERSION, renderLetter, type Letter } from "./email-layout";

export const templateNames = [
  "application_received", "interest_registered", "duplicate_receipt",
  "shortlist_update", "interview_invite", "rejection_notice", "pos_funded_invite",
  "reference_request", "staff_invite", "privacy_verification", "worker_alert",
  "admin_mfa_code", "aegis_stepup_otp", "aegis_security_alert",
  "staff_reset", "password_changed", "passkey_registered", "passkey_removed", "staff_recovery",
] as const;
export type EmailTemplateName = (typeof templateNames)[number];

export function composeLetter(name: EmailTemplateName, v: Record<string, string>, origin: string): Letter {
  function need(key: string) {
    if (!v[key]?.trim()) throw new Error(`Missing ${key} in ${name}`);
    return v[key].trim();
  }
  const candidate = { candidate: true, team: "Recruitment Team" };
  const hello = () => `Hello ${need("candidateName")},`;
  const role = () => need("role");
  const reference = () => need("reference");
  const security = { team: "Security Team", section: "Workspace security" };
  const safe = (key: string) => maskSecretTokensInText(redactString(need(key)));
  switch (name) {
    case "application_received":
      return {
        ...candidate, section: "Application receipt", headline: "We’ve received your application",
        subject: `Application received — ${role()} at Quantum Forge Labs`,
        preheader: "Your reference and what happens next.",
        blocks: [hello(), `Thank you for applying for the ${role()} role at Quantum Forge Labs. We’ve received your CV and answers.`,
          { label: "Application reference", reference: reference() },
          "Our hiring team will review your application and contact you if you progress to the next stage.",
          v.timelineNote?.trim() || "",
          "Need to update your details? Reply to this email with your reference and we’ll help."],
      };
    case "interest_registered":
      return {
        ...candidate, section: "Proposed role", headline: "We’ve registered your interest",
        subject: `Interest registered — ${role()} at Quantum Forge Labs`,
        preheader: "We’ll keep your interest on file while funding and approval are pending.",
        blocks: [hello(), `Thank you for registering your interest in the proposed ${role()} role.`,
          { label: "Expression of interest reference", reference: reference() },
          "This position depends on funding and approval. If recruitment opens, we may invite you to review the confirmed terms and submit a full application."],
      };
    case "duplicate_receipt": {
      const kind = reference().startsWith("QFL-EOI-") ? "expression of interest" : "application";
      return {
        ...candidate, section: "Submission record", headline: `Your ${kind} is on file`,
        subject: `Your existing ${kind} for ${role()} — QFL Careers`,
        preheader: "Keep your original reference. You don’t need to submit again.",
        blocks: [hello(), `We already have your ${kind} for ${role()} in this hiring cycle. Your original submission is still on file.`,
          { label: "Original reference", reference: reference() },
          "You don’t need to resubmit. To make a correction, reply with your reference."],
      };
    }
    case "shortlist_update":
      return {
        ...candidate, section: "Application update", headline: "You’ve been shortlisted",
        subject: `Shortlist update — ${role()} at Quantum Forge Labs`,
        preheader: "A note from the hiring team about the next step.",
        blocks: [hello(), `We’ve shortlisted your application for ${role()}.`, need("customMessage"), { receipt: reference() }],
      };
    case "interview_invite":
      return {
        ...candidate, section: "Interview", headline: "We’d like to meet you",
        subject: `Interview invitation — ${role()} at Quantum Forge Labs`,
        preheader: "Please reply to confirm your availability.",
        blocks: [hello(), `We’d like to invite you to interview for the ${role()} role at Quantum Forge Labs.`,
          { note: need("customMessage") },
          "Please reply to confirm your availability or let us know if you need a different time.",
          { receipt: reference() }],
      };
    case "rejection_notice":
      return {
        ...candidate, section: "Hiring decision", headline: "An update on your application",
        subject: `Your application for ${role()} — Quantum Forge Labs`,
        preheader: "Thank you for the time and care you put into your application.",
        blocks: [hello(), `After reviewing your application for ${role()}, we’ve decided not to take it further.`,
          need("customMessage"), "Thank you for your time and interest in our work. We wish you well in your search.",
          { receipt: reference() }],
      };
    case "pos_funded_invite":
      return {
        ...candidate, section: "Point of sale programme", headline: "Applications are now open",
        subject: `Invitation to apply — ${role()} at Quantum Forge Labs`,
        preheader: "Review the confirmed terms and submit a separate application.",
        blocks: [hello(), `You registered interest in ${role()}. Funding and terms are now confirmed, and we’re accepting applications.`,
          "Your expression of interest remains on file separately. To be considered, please submit a full application.",
          { action: "Review role and apply", url: need("applyUrl") }],
      };
    case "reference_request":
      return {
        team: candidate.team, section: "Confidential reference", headline: "A request for a professional reference",
        subject: "Professional reference request — Quantum Forge Labs",
        preheader: "Use the private link to provide a reference or decline.",
        blocks: [`Hello ${need("refereeName")},`,
          `${need("candidateName")} has listed you, with your permission, as a referee for the ${role()} role at Quantum Forge Labs.`,
          `Please use this single-use link before ${need("expiresAt")} to complete the questionnaire or decline.`,
          { action: "Review reference request", url: need("referenceUrl") },
          "Only authorised hiring staff can see your response. Please keep this link private."],
      };
    case "privacy_verification":
      return {
        candidate: true, team: "Privacy Team", section: "Candidate privacy", headline: "Confirm your privacy request",
        subject: "Verify your recruitment privacy request — Quantum Forge Labs",
        preheader: "One more step is needed before our privacy team can begin.",
        blocks: [`Hello ${v.requesterName?.trim() || "Applicant"},`,
          `We received a request for ${need("requestType").replaceAll("_", " ")} relating to your recruitment records. Please open the page and confirm your request there.`,
          { action: "Review privacy request", url: need("verifyUrl") },
          "If you didn’t make this request, you can safely ignore this email."],
      };
    case "staff_invite":
      return {
        team: "Administration", section: "Staff invitation", headline: "Welcome to the recruitment workspace",
        subject: "Welcome to QFL Careers — set up your staff account",
        preheader: "Use your single-use temporary password below within 24 hours to set up your account.",
        blocks: [`Hello ${need("staffName")},`, `Your QFL Careers account is ready. Your role is ${role()}.`,
          { label: "Temporary password (single-use, expires in 24 hours)", reference: need("temporaryPassword") },
          "Choose “First sign-in or temporary password” and enter your work email and the temporary password above. Then verify your email, choose a new password and create your passkey.",
          v.setupNote?.trim() || "", { action: "Set up your account", url: need("loginUrl") },
          "If you weren’t expecting this invitation, contact your administrator immediately and do not share this password."],
      };
    case "staff_reset":
      return {
        ...security, headline: "Your administrator has reset your access",
        subject: "Your administrator has reset your access — QFL Careers",
        preheader: "Use your single-use temporary password below within 24 hours to regain access.",
        blocks: [`Hello ${need("staffName")},`,
          "Your previous sessions and passkeys have ended. Use the single-use temporary password below within 24 hours to verify your email, choose a new password and create a new passkey.",
          { label: "Temporary password (single-use, expires in 24 hours)", reference: need("temporaryPassword") },
          { action: "Reset and sign in", url: need("loginUrl") },
          "If you didn’t expect this, contact your administrator immediately."],
      };
    case "password_changed":
    case "passkey_registered":
    case "passkey_removed":
    case "staff_recovery": {
      const [headline, message] = {
        password_changed: ["Your staff password has changed", "Your workspace password was updated. Complete passkey setup before signing in."],
        passkey_registered: ["Your passkey is ready", "Use your passkey to sign in to QFL Careers and to confirm sensitive actions."],
        passkey_removed: ["Your passkey was removed", "The previous passkey and recovery codes for your workspace account no longer work."],
        staff_recovery: ["Account recovery started", "An emergency code was used to start recovery of your staff account. Your previous sessions have ended."],
      }[name];
      return { ...security, headline, subject: headline + " — QFL Careers", preheader: "Contact your administrator immediately if you didn’t expect this change.",
        blocks: [`Hello ${need("staffName")},`, message, "If you didn’t expect this, contact your administrator immediately."] };
    }
    case "admin_mfa_code":
    case "aegis_stepup_otp": {
      const elevated = name === "aegis_stepup_otp";
      if (!/^\d{6}$/.test(need("code"))) throw new Error("Invalid verification code");
      return {
        ...security, headline: elevated ? "Confirm elevated access" : "Verify your work email",
        subject: elevated ? "QFL AEGIS step-up verification" : "QFL Careers sign-in verification",
        preheader: "This code expires in five minutes. Never share it with anyone.",
        blocks: [elevated ? `Hello ${need("staffName")},` : "",
          elevated ? "Enter this code in your current AEGIS session to confirm elevated access." : "Enter this code in QFL Careers to continue setting up your passkey.",
          { code: need("code") }, "This code works once and expires in 5 minutes. Never share it with anyone.",
          elevated ? `Request IP: ${safe("clientIp")}\nIf you didn’t request access, revoke your sessions immediately in AEGIS Security.` :
            "If you didn’t try to sign in, contact your workspace administrator immediately."],
      };
    }
    case "worker_alert":
      return {
        team: "Operations", section: "Pipeline alert", headline: "A background task needs attention",
        subject: "[QFL Careers Ops] Background task alert", preheader: "Review the operation and its retry status in the pipeline.",
        blocks: [{ facts: [["Topic", safe("topic")], ["Operation", safe("operationKey")], ["Error", safe("error")]] },
          { action: "Inspect pipeline", url: need("pipelineUrl") }],
      };
    case "aegis_security_alert":
      return {
        ...security, section: "AEGIS security", headline: "Review a security event",
        subject: `[AEGIS ${safe("severity").toUpperCase()}] Security alert`, preheader: "Check the event details in your security dashboard.",
        blocks: [{ facts: [["Severity", safe("severity").toUpperCase()], ["Type", safe("type")],
          ["Source IP", safe("ip")], ["Path", safe("path").split(/[?#]/)[0]], ["Rule", safe("rule")], ["Event ID", safe("eventId")]] },
          { action: "Open AEGIS", url: origin + "/pro-admin/aegis" }],
      };
  }
}

export function renderEmailTemplate(templateName: EmailTemplateName, variables: Record<string, string>) {
  const origin = getAppOrigin();
  const letter = composeLetter(templateName, variables, origin);
  // Keep one-time credentials and signed URLs out of searchable metadata.
  const metadata: Record<string, string> = {};
  for (const key of ["reference", "eventId", "severity", "type", "challengeId"]) {
    if (variables[key]) metadata[key] = variables[key];
  }
  const { subject, textBody, htmlBody } = renderLetter(letter, origin);
  return { templateName, templateVersion: EMAIL_VERSION, subject, textBody, htmlBody, variables: metadata };
}
