import { spawn } from "child_process";
import path from "path";
import { sha256 } from "./crypto";
import type { ParsedCvProfile } from "@/db/schema";
import { EICAR_SIGNATURE, scanBufferForMalware } from "./security/av-scanner";
import { reconstructCleanPdf } from "./security/pdf-cdr";

export { EICAR_SIGNATURE };

export const MAX_CV_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024); // 5 MB
export const MIME_PDF = "application/pdf";

const DANGEROUS_EXTENSIONS = new Set([
  "exe",
  "dll",
  "bat",
  "cmd",
  "com",
  "scr",
  "pif",
  "vbs",
  "vbe",
  "js",
  "jse",
  "mjs",
  "cjs",
  "php",
  "phtml",
  "phar",
  "asp",
  "aspx",
  "jsp",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "py",
  "rb",
  "pl",
  "jar",
  "war",
  "html",
  "htm",
  "svg",
  "xhtml",
  "xml",
  "doc",
  "docx",
  "docm",
  "xls",
  "xlsx",
  "xlsm",
  "ppt",
  "pptx",
  "zip",
  "rar",
  "7z",
  "tar",
  "gz",
  "rtf",
  "lnk",
]);

export class DocumentValidationError extends Error {
  status: number;
  code: string;
  suspicious: boolean;
  constructor(status: number, code: string, message: string, suspicious = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.suspicious = suspicious;
  }
}

export function sanitizeFilename(name: string): string {
  const base = name.replace(/^.*[/\\]/, "").replace(/[^\w.\-() ]+/g, "_").trim();
  return (base || "document.pdf").slice(0, 120);
}

/**
 * Validates filename against null bytes, path traversal, double extensions, and non-PDF extensions.
 */
export function validateUploadFilename(rawFilename: string): string {
  if (!rawFilename || typeof rawFilename !== "string") {
    throw new DocumentValidationError(400, "INVALID_FILENAME", "Missing filename.", false);
  }
  if (rawFilename.includes("\u0000") || /[\u0001-\u001F\u007F]/.test(rawFilename)) {
    throw new DocumentValidationError(400, "MALICIOUS_FILENAME", "Filename contains illegal control characters.", true);
  }
  if (rawFilename.includes("..") || rawFilename.includes("/") || rawFilename.includes("\\")) {
    throw new DocumentValidationError(400, "PATH_TRAVERSAL_FILENAME", "Filename contains illegal path characters.", true);
  }

  const trimmed = rawFilename.trim();
  const segments = trimmed.split(".").filter(Boolean);
  if (segments.length < 2) {
    throw new DocumentValidationError(415, "PDF_ONLY", "Only PDF files (.pdf) are accepted.", false);
  }

  const finalExt = segments[segments.length - 1].toLowerCase();
  if (finalExt !== "pdf") {
    throw new DocumentValidationError(
      415,
      "PDF_ONLY",
      "Only PDF files are accepted. Please export your CV as a PDF and try again.",
      DANGEROUS_EXTENSIONS.has(finalExt)
    );
  }

  // Reject double extensions like cv.pdf.exe, cv.php.pdf, cv.html.pdf, cv.docx.pdf
  for (let i = 1; i < segments.length - 1; i++) {
    const innerExt = segments[i].toLowerCase();
    if (DANGEROUS_EXTENSIONS.has(innerExt)) {
      throw new DocumentValidationError(
        415,
        "DOUBLE_EXTENSION_BLOCKED",
        "Suspicious double file extension rejected. Rename to a simple .pdf filename.",
        true
      );
    }
  }

  return sanitizeFilename(trimmed);
}

export interface SandboxPdfResult {
  ok: boolean;
  code?: string;
  reason?: string;
  matchedToken?: string;
  suspicious?: boolean;
  malware?: boolean;
  pdfVersion?: string;
  pageCount?: number;
  objectCount?: number;
  extractedText?: string;
}

/**
 * Executes PDF structural validation, active-content inspection, decompression-bomb checks,
 * and text extraction inside an isolated Node child process (zero secrets, bounded heap, kill timeout).
 */
export async function runSandboxedPdfInspection(
  buffer: Buffer,
  timeoutMs = 6000
): Promise<SandboxPdfResult> {
  const workerPath = path.resolve(process.cwd(), "src/lib/security/pdf-sandbox-worker.mjs");

  return new Promise<SandboxPdfResult>((resolve) => {
    const child = spawn(
      process.execPath,
      ["--max-old-space-size=128", workerPath, String(MAX_CV_BYTES)],
      {
        env: { NODE_ENV: "production" }, // Zero secrets passed into parser sandbox
        stdio: ["pipe", "pipe", "pipe"],
      }
    );

    const outChunks: Buffer[] = [];
    let settled = false;

    const finish = (res: SandboxPdfResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      finish({
        ok: false,
        code: "SANDBOX_TIMEOUT",
        reason: "PDF parsing exceeded strict safety time limit.",
        suspicious: true,
      });
    }, timeoutMs);

    child.stdout.on("data", (c: Buffer) => outChunks.push(c));
    child.on("error", () => {
      finish({
        ok: false,
        code: "SANDBOX_EXEC_ERROR",
        reason: "Isolated PDF validation worker failed to start (fail-closed).",
        suspicious: true,
      });
    });

    child.on("close", () => {
      const rawOut = Buffer.concat(outChunks).toString("utf8").trim();
      if (!rawOut) {
        finish({
          ok: false,
          code: "SANDBOX_EMPTY_OUTPUT",
          reason: "PDF validation worker terminated without output (fail-closed).",
          suspicious: true,
        });
        return;
      }
      try {
        finish(JSON.parse(rawOut) as SandboxPdfResult);
      } catch {
        finish({
          ok: false,
          code: "SANDBOX_INVALID_OUTPUT",
          reason: "Malformed output from PDF validation worker (fail-closed).",
          suspicious: true,
        });
      }
    });

    child.stdin.on("error", () => {
      // ignore EPIPE if child rejected early
    });
    child.stdin.end(buffer);
  });
}

/**
 * Pre-acceptance synchronous & magic-byte validation for PDF-only CV uploads (Phase 2.1).
 */
export async function validateAndDetectUpload(
  buffer: Buffer,
  filename: string,
  declaredMime?: string
): Promise<{ detectedMime: string; sha256Hash: string; safeFilename: string }> {
  if (buffer.length === 0) {
    throw new DocumentValidationError(422, "EMPTY_FILE", "Uploaded file is empty.", false);
  }
  if (buffer.length > MAX_CV_BYTES) {
    throw new DocumentValidationError(
      413,
      "FILE_TOO_LARGE",
      `CV file exceeds the ${Math.round(MAX_CV_BYTES / (1024 * 1024))} MB limit.`,
      false
    );
  }

  const safeFilename = validateUploadFilename(filename);

  // Reject mismatch if client explicitly declared a non-PDF MIME (ignoring generic octet-stream/empty)
  const cleanDeclared = (declaredMime || "").split(";")[0].trim().toLowerCase();
  if (
    cleanDeclared &&
    cleanDeclared !== MIME_PDF &&
    cleanDeclared !== "application/octet-stream" &&
    cleanDeclared !== "application/x-pdf"
  ) {
    throw new DocumentValidationError(
      415,
      "MIME_MISMATCH",
      "Only PDF files (application/pdf) are accepted.",
      true
    );
  }

  // Strict magic header check at offset 0: %PDF-1.[0-7] or %PDF-2.0 (rejects polyglots & non-PDFs)
  const head = buffer.subarray(0, 16).toString("latin1");
  if (!/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(head)) {
    const hasLaterPdf = buffer.indexOf("%PDF-") > 0;
    throw new DocumentValidationError(
      415,
      hasLaterPdf ? "PDF_POLYGLOT" : "UNSUPPORTED_MEDIA_TYPE",
      hasLaterPdf
        ? "File rejected: unexpected data found before PDF header."
        : "Only genuine PDF files are accepted.",
      true
    );
  }

  // Require %%EOF marker near the end of the file (reject truncated/corrupt files)
  const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString("latin1");
  if (!tail.includes("%%EOF")) {
    throw new DocumentValidationError(
      415,
      "TRUNCATED_PDF",
      "Uploaded PDF appears truncated or corrupted (missing %%EOF).",
      true
    );
  }

  return { detectedMime: MIME_PDF, sha256Hash: sha256(buffer), safeFilename };
}

export interface ScanExtractResult {
  scanStatus: "clean" | "infected" | "failed";
  scanNote: string;
  extractedText: string;
  extractionQuality: "high" | "low" | "unreadable";
  parsedProfile: ParsedCvProfile | null;
  avEngine: string;
  pageCount: number | null;
  cdrApplied: boolean;
  cleanPdfBuffer?: Buffer;
  threatCategory?: "malware_detected" | "suspicious_pdf" | "malicious_upload";
  matchedRule?: string;
}

/**
 * Full Phase 2.2–2.4 processing pipeline:
 * 1. Antivirus scan (ClamAV clamd + signature engine — FAIL-CLOSED if scanner unavailable)
 * 2. Isolated sandboxed PDF structural + active-content + decompression-bomb inspection
 * 3. Content Disarm & Reconstruction (CDR) producing a clean PDF copy
 * 4. Safe text extraction & structured CV profile parsing
 */
export async function scanAndExtractDocument(
  buffer: Buffer,
  detectedMime: string
): Promise<ScanExtractResult> {
  if (detectedMime !== MIME_PDF) {
    return {
      scanStatus: "failed",
      scanNote: "Only PDF files are permitted.",
      extractedText: "",
      extractionQuality: "unreadable",
      parsedProfile: null,
      avEngine: "policy-gate",
      pageCount: null,
      cdrApplied: false,
      threatCategory: "malicious_upload",
      matchedRule: "non_pdf_mime",
    };
  }

  // 1. AV scan (fail closed if scanner unavailable)
  const av = await scanBufferForMalware(buffer);
  if (av.status === "infected") {
    return {
      scanStatus: "infected",
      scanNote: av.note,
      extractedText: "",
      extractionQuality: "unreadable",
      parsedProfile: null,
      avEngine: av.engine,
      pageCount: null,
      cdrApplied: false,
      threatCategory: "malware_detected",
      matchedRule: av.signature || "av_signature",
    };
  }
  if (av.status === "scanner_unavailable") {
    return {
      scanStatus: "failed",
      scanNote: av.note,
      extractedText: "",
      extractionQuality: "unreadable",
      parsedProfile: null,
      avEngine: av.engine,
      pageCount: null,
      cdrApplied: false,
      threatCategory: "malicious_upload",
      matchedRule: "av_fail_closed",
    };
  }

  // 2. Isolated sandboxed PDF inspection & text extraction
  const sandbox = await runSandboxedPdfInspection(buffer);
  if (!sandbox.ok) {
    return {
      scanStatus: sandbox.malware || sandbox.code === "ACTIVE_PDF_CONTENT" ? "infected" : "failed",
      scanNote: sandbox.reason || "PDF failed structural safety checks.",
      extractedText: "",
      extractionQuality: "unreadable",
      parsedProfile: null,
      avEngine: av.engine,
      pageCount: null,
      cdrApplied: false,
      threatCategory: sandbox.malware ? "malware_detected" : "suspicious_pdf",
      matchedRule: sandbox.matchedToken || sandbox.code || "pdf_sandbox_rejected",
    };
  }

  // 3. Content Disarm & Reconstruction (CDR) — produce clean copy without scripts/metadata
  const extractedText = sandbox.extractedText || "";
  const cdr = await reconstructCleanPdf(buffer, extractedText);

  const readableLen = extractedText.replace(/\s+/g, "").length;
  const extractionQuality =
    readableLen >= 100 ? "high" : readableLen >= 25 ? "low" : "unreadable";

  return {
    scanStatus: "clean",
    scanNote: `PDF verified clean (${av.engine}, ${cdr.method}, ${sandbox.pageCount ?? 1}p).`,
    extractedText,
    extractionQuality,
    parsedProfile: extractionQuality === "unreadable" ? null : parseCvTextToProfile(extractedText),
    avEngine: av.engine,
    pageCount: sandbox.pageCount ?? 1,
    cdrApplied: cdr.cdrApplied,
    cleanPdfBuffer: cdr.buffer,
  };
}

/**
 * Strips PII and protected demographic attributes prior to AI scoring (PRD 8.4).
 */
export function redactPiiForAi(
  rawText: string,
  candidate?: { fullName?: string; email?: string; phone?: string; city?: string }
): { redactedText: string; sourceTextHash: string } {
  let text = rawText;

  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]");

  text = text.replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3,4}\)?[\s.-]?){2,3}\d{3,4}/g, (m) => {
    const digits = m.replace(/\D/g, "");
    return digits.length >= 9 && digits.length <= 15 ? "[REDACTED_PHONE]" : m;
  });

  text = text.replace(
    /^(?:\s*(?:date of birth|dob|age|gender|sex|nationality|state of origin|religion|marital status|passport|nin|bvn)\s*[:\-].*)$/gim,
    "[REDACTED_DEMOGRAPHIC]"
  );

  if (candidate?.fullName) {
    const parts = candidate.fullName
      .split(/\s+/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 3);
    for (const part of parts) {
      const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(new RegExp(`\\b${escaped}\\b`, "gi"), "[REDACTED_NAME]");
    }
  }

  const normalized = text.replace(/\r\n/g, "\n").trim();
  return {
    redactedText: normalized,
    sourceTextHash: sha256(normalized),
  };
}

const KNOWN_SKILLS = [
  "SMT",
  "Surface-Mount Technology",
  "Hanwha",
  "PCB",
  "Reflow",
  "AOI",
  "SPI",
  "ISO 9001",
  "Quality Assurance",
  "Root Cause Analysis",
  "CAPA",
  "Telecom",
  "4G",
  "5G",
  "CPE",
  "Wi-Fi",
  "RF",
  "Firmware",
  "Embedded Linux",
  "C/C++",
  "LED Lighting",
  "Supply Chain",
  "Procurement",
  "ERP",
  "CRM",
  "B2B Sales",
  "Enterprise Sales",
  "Tender",
  "Collections",
  "POS",
  "EMV",
  "PCI",
  "ESD",
  "Preventive Maintenance",
  "HSE",
  "ACA",
  "ACCA",
  "Inventory Costing",
];

export function parseCvTextToProfile(text: string): ParsedCvProfile {
  const yearsMatch = text.match(/(\d{1,2})\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:experience|in\s+)/i);
  const estimatedYearsExperience = yearsMatch ? Math.min(45, Number(yearsMatch[1])) : null;

  const lower = text.toLowerCase();
  const skills = KNOWN_SKILLS.filter((s) => lower.includes(s.toLowerCase()));

  const lines = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const education = lines
    .filter((l) => /\b(B\.?Sc|B\.?Eng|M\.?Sc|MBA|HND|OND|ACCA|ACA|Bachelor|Master|Diploma|University|Polytechnic)\b/i.test(l))
    .slice(0, 5);

  const achievements = lines
    .filter((l) => /(?:\d+%|\$\d|₦\d|reduced|increased|commissioned|delivered|closed|led|improved|achieved)/i.test(l))
    .slice(0, 8);

  const roles: { title: string; company: string; duration?: string }[] = [];
  for (const line of lines) {
    const roleMatch = line.match(
      /^([A-Za-z &/\-]{4,55})\s+(?:at|—|-|\|)\s+([A-Za-z0-9 &.,\-]{2,55})(?:\s*\(([^)]{3,25})\))?$/
    );
    if (roleMatch && roles.length < 6) {
      roles.push({
        title: roleMatch[1].trim(),
        company: roleMatch[2].trim(),
        duration: roleMatch[3]?.trim(),
      });
    }
  }

  const unknowns: string[] = [];
  if (estimatedYearsExperience === null) unknowns.push("Total years of relevant experience not explicitly stated.");
  if (education.length === 0) unknowns.push("Formal education/certifications not clearly parsed.");
  if (roles.length === 0) unknowns.push("Employment chronology requires manual inspection of original CV.");

  return {
    estimatedYearsExperience,
    roles,
    education,
    skills,
    achievements,
    unknowns,
  };
}

/**
 * Prevents spreadsheet formula injection (PRD 13.2 + EGM Nit).
 */
export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  const guarded = /^[\s\t\r\n]*[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}
