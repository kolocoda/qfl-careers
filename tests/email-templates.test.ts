import { afterEach, describe, expect, it, vi } from "vitest";
import { maskSecretTokensInText } from "@/lib/crypto";
import { renderEmailTemplate, templateNames } from "@/lib/email-templates";
import { TEST_NOTICE } from "@/lib/email-layout";
import { renderSamples, sampleOrigin } from "../scripts/email-samples";

const candidate = { candidateName: "Ada", role: "Engineer", reference: "QFL-APP-7KDM-4XPT" };
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("Careers email", () => {
  const samples = renderSamples();
  it.each(samples)("renders $id in HTML and text with a distinct test edition", ({ test, normal, id }) => {
    expect(test.subject).toMatch(/^\[TEST\] /);
    expect(test.textBody.startsWith(TEST_NOTICE)).toBe(true);
    expect(test.htmlBody).toContain(TEST_NOTICE);
    if (id === "delivery_check") {
      expect(test.subject).toBe("[TEST] QFL Careers email delivery check");
      expect(test.textBody).toContain("WAT");
      expect(normal).toBeNull();
    } else {
      expect(test.textBody).toBe(TEST_NOTICE + "\n\n" + normal!.textBody);
      expect(test.subject).toBe("[TEST] " + normal!.subject);
      expect(normal!.htmlBody).not.toContain(TEST_NOTICE);
    }
    for (const mail of [test, normal]) {
      if (!mail) continue;
      expect(mail.htmlBody).toContain("prefers-color-scheme:dark");
      expect(mail.htmlBody).toContain("lockup-white.png");
      expect(mail.htmlBody).toContain("lockup-graphite.png");
      expect(mail.htmlBody).toContain("lockup.png");
      expect(mail.htmlBody).not.toMatch(/\{\{|undefined|<script|javascript:/);
      expect(mail.preheader.length).toBeGreaterThan(10);
      for (const [, href] of mail.htmlBody.matchAll(/href="([^"]+)"/g)) {
        expect(new URL(href).origin).toBe(sampleOrigin);
        expect(mail.textBody).toContain(href);
      }
      const normalise = (text: string) => text.replace(/ · |: /g, " ").replace(/\s+/g, " ");
      const visible = normalise(mail.htmlBody.replace(/<[^>]+>/g, " ").replaceAll("&amp;", "&").replaceAll("&nbsp;", " "));
      for (const line of mail.textBody.split("\n").filter(Boolean)) {
        if (!line.startsWith("https:")) expect(visible).toContain(normalise(line));
      }
    }
  });

  it("keeps all production names represented without sending, even with a provider key", () => {
    vi.stubEnv("RESEND_API_KEY", "fake");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const ids = renderSamples().map(s => s.id);
    expect(ids).toEqual(expect.arrayContaining([...templateNames]));
    expect(new Set(ids).size).toBe(ids.length);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves long and multiline recruiter input as inert text", () => {
    const customMessage = "First & second\n<img src=x> " + "x".repeat(3600);
    const mail = renderEmailTemplate("interview_invite", { ...candidate, customMessage, candidateName: "O'Neil".repeat(20) });
    expect(mail.htmlBody).toContain("First &amp; second<br>&lt;img src=x&gt;");
    expect(mail.htmlBody).toContain("O&#39;Neil".repeat(20));
    expect(mail.textBody).toContain(customMessage);
    expect(mail.htmlBody).not.toContain("<img src=x>");
  });

  it("omits absent notes and refuses placeholders, missing values and header line breaks", () => {
    const standard = renderEmailTemplate("application_received", candidate);
    expect(renderEmailTemplate("application_received", { ...candidate, timelineNote: "" })).toEqual(standard);
    expect(() => renderEmailTemplate("application_received", {})).toThrow(/Missing/);
    expect(() => renderEmailTemplate("application_received", { ...candidate, role: "{{unknown}}" })).toThrow(/placeholder/);
    expect(() => renderEmailTemplate("application_received", { ...candidate, role: "A\r\nB" })).toThrow(/subject/);
  });

  it.each(["javascript:alert(1)", "https://other.invalid", "https://user@careers.example.invalid"])("rejects unsafe destinations (%s)", applyUrl => {
    vi.stubEnv("APP_ORIGIN", sampleOrigin);
    expect(() => renderEmailTemplate("pos_funded_invite", { ...candidate, applyUrl })).toThrow(/URL/);
  });

  it("preserves signed links in the recipient copy and masks them elsewhere", () => {
    vi.stubEnv("APP_ORIGIN", sampleOrigin);
    const token = "example_do_not_share";
    const applyUrl = sampleOrigin + "/jobs/pos/apply?invite=" + token + "&other=value";
    const mail = renderEmailTemplate("pos_funded_invite", { ...candidate, applyUrl });
    expect(mail.htmlBody).toContain(applyUrl.replace("&", "&amp;"));
    expect(mail.textBody).toContain(applyUrl);
    expect(JSON.stringify(mail.variables) + mail.subject + maskSecretTokensInText(mail.textBody)).not.toContain(token);
  });

  it.each(["admin_mfa_code", "aegis_stepup_otp"] as const)("keeps %s secret in staff views", name => {
    const code = "123456";
    const mail = renderEmailTemplate(name, { code, staffName: "Test", clientIp: "192.0.2.7" });
    expect(mail.textBody).toContain(code);
    expect(mail.htmlBody).toContain(code);
    expect(JSON.stringify(mail.variables) + mail.subject + maskSecretTokensInText(mail.textBody, name)).not.toContain(code);
  });

  it.each(["staff_invite", "staff_reset"] as const)("includes temporaryPassword in %s email while redacting staff views", name => {
    vi.stubEnv("APP_ORIGIN", sampleOrigin);
    const temporaryPassword = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";
    const mail = renderEmailTemplate(name, {
      staffName: "Chris",
      role: "Administrator",
      loginUrl: sampleOrigin + "/pro-admin/login",
      temporaryPassword,
    });
    expect(mail.textBody).toContain(temporaryPassword);
    expect(mail.htmlBody).toContain(temporaryPassword);
    expect(JSON.stringify(mail.variables) + mail.subject + maskSecretTokensInText(mail.textBody, name)).not.toContain(temporaryPassword);
  });
});
