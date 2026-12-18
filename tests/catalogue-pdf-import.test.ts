import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetTestDatabase } from "@/db/client";
import { postings, requisitions, roleProfiles, rubricVersions, users } from "@/db/schema";
import { hashPassword, newId } from "@/lib/crypto";
import {
  commitExtractedCatalogueProfile,
  extractCatalogueProfileFromPdf,
  parseJdTextDeterministically,
} from "@/services/catalogue-pdf-service";

function buildSyntheticJdPdf(lines: string[]): Buffer {
  const escaped = lines.map((l) => `(${l.replace(/([()\\])/g, "\\$1")}) Tj T*`).join("\n");
  const stream = `BT\n/F1 11 Tf\n50 750 Td\n14 TL\n${escaped}\nET\n`;
  const pdf =
    `%PDF-1.4\n` +
    `1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n` +
    `2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n` +
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >> endobj\n` +
    `4 0 obj << /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}endstream\nendobj\n` +
    `xref\n0 5\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000198 00000 n \n` +
    `trailer << /Size 5 /Root 1 0 R >>\nstartxref\n500\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

describe("Catalogue PDF Job Description Upload & Auto-Extraction", () => {
  it("extracts structured JD fields from a PDF, saves to Batch 8 without auto-publishing, and auto-creates Draft Requisition + AI Rubric", async () => {
    await resetTestDatabase();
    const db = await getDb();

    const adminId = newId("usr");
    await db.insert(users).values({
      id: adminId,
      email: "admin-jd@quantumforgelabs.com",
      name: "Admin JD",
      role: "admin",
      passwordHash: hashPassword("StrongPass!2026J"),
      allRequisitionsAccess: true,
      canPublish: true,
      canApproveRubric: true,
    });

    const actor = {
      sessionId: "sess_jd",
      userId: adminId,
      email: "admin-jd@quantumforgelabs.com",
      name: "Admin JD",
      role: "admin" as const,
      canPublish: true,
      canDecide: true,
      canExport: true,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
      mfaVerified: true,
    };

    const pdfBuf = buildSyntheticJdPdf([
      "Job Title: Senior Firmware Reliability Engineer",
      "Department: Embedded Engineering",
      "Product Line: Telecom Equipment",
      "Reports To: Head of Hardware Engineering",
      "Location: On-site at QFL Enugu factory",
      "Role Overview",
      "Own board bring-up, RTOS stability, and OTA field diagnostics for QFL telecom routers manufactured in Enugu.",
      "Key Responsibilities",
      "- Architect deterministic C and C++ firmware pipelines for STM32 and ARM SoCs.",
      "- Lead automated hardware-in-the-loop regression testing before factory release.",
      "Required Qualifications",
      "- BSc in Electrical or Computer Engineering with 6+ years embedded firmware experience.",
      "- Proven production track record shipping telecom or industrial hardware.",
      "Preferred Experience",
      "- Familiarity with ISO 9001 factory test jigs and automated calibration.",
      "How Performance Is Measured",
      "- Field Crash Rate: Maintain under 0.1 percent firmware crash rate across deployed units.",
      "Compensation",
      "NGN 2,200,000 to NGN 3,000,000 gross per month",
    ]);

    const extracted = await extractCatalogueProfileFromPdf({
      buffer: pdfBuf,
      filename: "Senior_Firmware_Reliability_Engineer_JD.pdf",
      actor,
    });

    expect(extracted.profile.title).toContain("Senior Firmware Reliability Engineer");
    expect(extracted.profile.department).toContain("Embedded Engineering");
    expect(extracted.profile.structuredJd.salaryCurrency).toBe("NGN");
    expect(extracted.profile.structuredJd.salaryMin).toBe(2200000);
    expect(extracted.profile.structuredJd.salaryMax).toBe(3000000);
    expect(extracted.profile.structuredJd.responsibilities[0].items.length).toBeGreaterThanOrEqual(2);
    expect(extracted.profile.structuredJd.requiredQualifications.length).toBeGreaterThanOrEqual(2);

    // Commit to Catalogue + automatically create Draft Requisition & AI Rubric (never auto-published!)
    const committed = await commitExtractedCatalogueProfile({
      profile: extracted.profile,
      sourceFilename: "Senior_Firmware_Reliability_Engineer_JD.pdf",
      createDraftRequisition: true,
      headcountTarget: 2,
      actor,
    });

    expect(committed.profile.sourceId).toBe("QFL-065");
    expect(committed.profile.batch).toBe(8);
    expect(committed.profile.batchLabel).toBe("Uploaded PDF JDs");
    expect(committed.draft).toBeTruthy();

    // Verify Draft Requisition & Posting exist in draft (NOT open/published) + Draft Rubric created
    const [reqRow] = await db
      .select()
      .from(requisitions)
      .where(eq(requisitions.profileId, committed.profile.id));
    expect(reqRow.status).toBe("draft");
    expect(reqRow.headcountTarget).toBe(2);

    const [postRow] = await db
      .select()
      .from(postings)
      .where(eq(postings.profileId, committed.profile.id));
    expect(postRow.state).toBe("draft");

    const rubrics = await db
      .select()
      .from(rubricVersions)
      .where(eq(rubricVersions.requisitionId, reqRow.id));
    expect(rubrics.length).toBeGreaterThanOrEqual(1);
    expect(rubrics[0].criteria.reduce((s, c) => s + c.weight, 0)).toBe(100);

    // Reject disguised/active-content PDF cleanly
    const maliciousPdf = Buffer.from(
      "%PDF-1.4\n1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF\n",
      "latin1"
    );
    await expect(
      extractCatalogueProfileFromPdf({ buffer: maliciousPdf, filename: "evil_jd.pdf", actor })
    ).rejects.toMatchObject({ suspicious: true });
  });

  it("handles USD expatriate JDs cleanly in deterministic parser", () => {
    const parsed = parseJdTextDeterministically(
      `Job Title: Principal SMT Process Advisor (Expatriate)
Department: Factory Operations
Compensation: US$5,500 to US$7,000 gross per month
Key Responsibilities
- Stabilise SMT pick-and-place throughput and train local process engineers.`,
      "SMT_Advisor.pdf"
    );
    expect(parsed.classification).toBe("expatriate");
    expect(parsed.structuredJd.salaryCurrency).toBe("USD");
    expect(parsed.structuredJd.salaryMin).toBe(5500);
    expect(parsed.structuredJd.salaryMax).toBe(7000);
  });
});
