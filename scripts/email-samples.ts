import { EMAIL_VERSION, renderLetter, type Letter } from "../src/lib/email-layout";
import { composeLetter, templateNames, type EmailTemplateName } from "../src/lib/email-templates";
import { formatWatDateTime } from "../src/lib/env";

export const sampleOrigin = "https://careers.example.invalid";
const reference = "QFL-APP-7KDM-4XPT";
const interest = "QFL-EOI-8YCQ-7LHX";
const role = "Field Service Engineer";
const proposed = "POS Support Technician";
const defaults = { role, reference, candidateName: "Adaeze Okafor" };
const interview = "Tuesday, 19 January 2027\n10:30 am WAT · 45 minutes\nEngineering reception, Enugu";
const inputs: Record<EmailTemplateName, Record<string, string>> = {
  staff_reset: { staffName: "Kemi", temporaryPassword: "sample-temp-code-24h", loginUrl: sampleOrigin + "/pro-admin/login" },
  password_changed: { staffName: "Kemi" },
  passkey_registered: { staffName: "Kemi" },
  passkey_removed: { staffName: "Kemi" },
  staff_recovery: { staffName: "Kemi" },
  application_received: {},
  interest_registered: { reference: interest, role: proposed },
  duplicate_receipt: {},
  shortlist_update: { customMessage: "Our team is reviewing examples of field repairs. Please reply with a short description of a fault you diagnosed and how you confirmed the fix." },
  interview_invite: { customMessage: interview },
  rejection_notice: { customMessage: "We appreciate the care you took to describe your experience supporting customers in the field." },
  pos_funded_invite: { role: proposed, applyUrl: sampleOrigin + "/jobs/pos/apply?invite=example" },
  reference_request: { refereeName: "Emeka Obi", expiresAt: "18 January 2027, 17:00 WAT", referenceUrl: sampleOrigin + "/reference/example" },
  privacy_verification: { requesterName: "Adaeze", requestType: "access", verifyUrl: sampleOrigin + "/privacy?verify=example" },
  staff_invite: { staffName: "Kemi", role: "Administrator", temporaryPassword: "sample-temp-code-24h", loginUrl: sampleOrigin + "/pro-admin/login", setupNote: "Save your administrator recovery codes offline when they appear. You’ll only see them once." },
  worker_alert: { topic: "Document processing", operationKey: "scan:example-01", error: "The document scan timed out.", pipelineUrl: sampleOrigin + "/pro-admin/pipeline" },
  admin_mfa_code: { code: "000000" },
  aegis_stepup_otp: { code: "000000", staffName: "Kemi", clientIp: "192.0.2.1" },
  aegis_security_alert: { eventId: "example-01", type: "Repeated sign-in attempts", severity: "high", ip: "192.0.2.1", path: "/pro-admin/login", rule: "Sign-in rate limit" },
};

export function sampleLetters(now = new Date()) {
  const letters: Record<string, Letter> = {};
  function add(name: EmailTemplateName, suffix = "", extra: Record<string, string> = {}) {
    letters[name + suffix] = composeLetter(name, { ...defaults, ...inputs[name], ...extra }, sampleOrigin);
  }
  for (const name of templateNames) add(name);
  add("application_received", "_timeline", { timelineNote: "We expect to finish this review by 22 January 2027." });
  add("duplicate_receipt", "_interest", { reference: interest, role: proposed });
  add("staff_invite", "_no_note", { role: "Recruiter", setupNote: "" });
  for (const requestType of ["correction", "withdrawal", "deletion", "human_review"]) {
    add("privacy_verification", "_" + requestType, { requestType, requesterName: "" });
  }

  // Design examples only. These are deliberately outside the production template registry.
  const examples: [string, string, string, string, string?][] = [
    ["offer", "We’d like to make you an offer", "Please review the terms shared by your recruiter.",
      "We’d like to offer you the Field Service Engineer position. Please review the terms from our recruitment team and reply with any questions."],
    ["hired", "Welcome to Quantum Forge Labs", "Your recruitment contact can help with your first day.",
      "We’re pleased to welcome you to the team as a Field Service Engineer. If you have questions about joining us, please reply to your recruiter."],
    ["declined", "We’ve recorded your decision", "Thank you for letting us know.",
      "We’ve recorded your decision to decline the Field Service Engineer offer. Thank you for taking the time to meet our team."],
    ["withdrawn", "Your application has been withdrawn", "We’ve acted on your withdrawal request.",
      "As requested, we’ve withdrawn your application for Field Service Engineer. If you didn’t request this, please contact us."],
    ["practical_assessment", "A practical assessment", "Please reply to confirm you can attend.",
      "We’d like to invite you to a practical assessment for Field Service Engineer. You’ll work through a sample equipment fault with an engineer. Please reply to confirm.", interview],
    ["interview_rescheduled", "Your interview time has changed", "Please check the new time and confirm by reply.",
      "We’re sorry for the change to your Field Service Engineer interview. Please reply to confirm this new appointment.", "Thursday, 21 January 2027\n2:00 pm WAT · 45 minutes\nEngineering reception, Enugu"],
    ["interview_cancelled", "Your interview has been cancelled", "Please don’t travel to the appointment.",
      "We’re sorry to cancel your Field Service Engineer interview. Please don’t travel to this appointment. You can reply with any questions.", interview],
  ];
  for (const [id, headline, preheader, message, note] of examples) {
    letters[id] = {
      candidate: true, section: "Recruitment", team: "Recruitment Team", headline, preheader,
      subject: `${headline} — ${role}`,
      blocks: ["Hello Adaeze,", message, note ? { note } : "", { receipt: reference }],
    };
  }
  letters.delivery_check = {
    subject: "QFL Careers email delivery check", section: "Delivery check", team: "Operations",
    headline: "Your test email has arrived", preheader: "Check the logo, reference and sample button on your device.",
    blocks: ["This is a sample from Quantum Forge Labs Careers. No application was created and no hiring decision was made.",
      { facts: [["Environment", "Local preview"], ["Rendered", formatWatDateTime(now)], ["Version", EMAIL_VERSION]] },
      { label: "Sample reference", reference }, { action: "Sample button", url: sampleOrigin + "/sample" }],
  };
  return letters;
}

export function renderSamples(now = new Date()) {
  return Object.entries(sampleLetters(now)).map(([id, letter]) => ({
    id,
    normal: id === "delivery_check" ? null : renderLetter(letter, sampleOrigin),
    test: renderLetter(letter, sampleOrigin, true),
  }));
}
