import zlib from "zlib";
import JSZip from "jszip";
import mammoth from "mammoth";
import { sha256 } from "./crypto";
import type { ParsedCvProfile } from "@/db/schema";

export const MAX_CV_BYTES = 5 * 1024 * 1024; // 5 MB (PRD 6.4)
const MAX_DOCX_ENTRIES = 500;
const MAX_DOCX_UNCOMPRESSED = 25 * 1024 * 1024;
const MAX_DOCX_RATIO = 20;

export const EICAR_SIGNATURE =
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

export const MIME_PDF = "application/pdf";
export const MIME_DOCX =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export class DocumentValidationError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function sanitizeFilename(name: string): string {
  const base = name.replace(/^.*[/\\]/, "").replace(/[^\w.\-() ]+/g, "_").trim();
  return (base || "document.pdf").slice(0, 120);
}

/**
 * Validates size, magic bytes, and structural container safety (DOCX ZIP-bomb protection).
 */
export async function validateAndDetectUpload(
  buffer: Buffer,
  filename: string
): Promise<{ detectedMime: string; sha256Hash: string; safeFilename: string }> {
  if (buffer.length === 0) {
    throw new DocumentValidationError(422, "EMPTY_FILE", "Uploaded file is empty.");
  }
  if (buffer.length > MAX_CV_BYTES) {
    throw new DocumentValidationError(
      413,
      "FILE_TOO_LARGE",
      "CV file exceeds the 5 MB limit."
    );
  }

  const safeFilename = sanitizeFilename(filename);

  // Check PDF magic bytes: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { detectedMime: MIME_PDF, sha256Hash: sha256(buffer), safeFilename };
  }

  // Check DOCX magic bytes: PK\x03\x04 + valid ZIP containing word/document.xml
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new DocumentValidationError(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "File is not a valid DOCX archive."
      );
    }

    const entries = Object.values(zip.files);
    if (entries.length > MAX_DOCX_ENTRIES) {
      throw new DocumentValidationError(
        415,
        "ARCHIVE_LIMIT_EXCEEDED",
        "DOCX archive contains too many entries."
      );
    }

    let totalUncompressed = 0;
    for (const entry of entries) {
      if (entry.dir) continue;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const meta = (entry as any)._data;
      const uncompressedSize = Number(meta?.uncompressedSize || 0);
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > MAX_DOCX_UNCOMPRESSED) {
        throw new DocumentValidationError(
          413,
          "ARCHIVE_TOO_LARGE",
          "DOCX uncompressed content exceeds safety limit."
        );
      }
    }
    if (buffer.length > 0 && totalUncompressed / buffer.length > MAX_DOCX_RATIO) {
      throw new DocumentValidationError(
        415,
        "SUSPICIOUS_COMPRESSION",
        "DOCX compression ratio exceeds safety limit."
      );
    }

    if (!zip.files["word/document.xml"]) {
      throw new DocumentValidationError(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Only PDF and DOCX files are accepted."
      );
    }

    return { detectedMime: MIME_DOCX, sha256Hash: sha256(buffer), safeFilename };
  }

  throw new DocumentValidationError(
    415,
    "UNSUPPORTED_MEDIA_TYPE",
    "File content does not match a valid PDF or DOCX document."
  );
}

/**
 * Pure TypeScript, zero-DOM PDF text extractor supporting literal/hex text operators
 * and FlateDecode streams. Works reliably across serverless, PGlite, and Node 20.
 */
function extractPdfText(buffer: Buffer): string {
  const latin = buffer.toString("latin1");
  const chunks: string[] = [];

  const decodePdfString = (raw: string): string => {
    return raw
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, " ")
      .replace(/\\t/g, " ")
      .replace(/\\\(/g, "(")
      .replace(/\\\)/g, ")")
      .replace(/\\\\/g, "\\");
  };

  const extractFromContentStream = (content: string) => {
    // Match (text) Tj or [(text) -10 (more)] TJ
    const tjMatches = content.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g);
    for (const m of tjMatches) {
      chunks.push(decodePdfString(m[1]));
    }
    const tjArrayMatches = content.matchAll(/\[([\s\S]*?)\]\s*TJ/g);
    for (const arr of tjArrayMatches) {
      const parts = arr[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g);
      let line = "";
      for (const p of parts) {
        line += decodePdfString(p[1]);
      }
      if (line.trim()) chunks.push(line);
    }
  };

  // Inspect streams with strict decompression-bomb caps (10 MB per stream, 20 MB total)
  const MAX_STREAM_INFLATE_BYTES = 10 * 1024 * 1024;
  const MAX_TOTAL_INFLATE_BYTES = 20 * 1024 * 1024;
  let totalInflatedBytes = 0;

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(latin)) !== null) {
    const rawStream = match[1];
    const headerBefore = latin.slice(Math.max(0, match.index - 200), match.index);
    let decoded = rawStream;
    if (headerBefore.includes("/FlateDecode")) {
      if (totalInflatedBytes >= MAX_TOTAL_INFLATE_BYTES) break;
      try {
        const remaining = Math.min(MAX_STREAM_INFLATE_BYTES, MAX_TOTAL_INFLATE_BYTES - totalInflatedBytes);
        const inflated = zlib.inflateSync(Buffer.from(rawStream, "latin1"), {
          maxOutputLength: remaining,
        });
        totalInflatedBytes += inflated.length;
        decoded = inflated.toString("latin1");
      } catch {
        continue;
      }
    }
    extractFromContentStream(decoded);
  }

  // Also check top-level BT..ET blocks outside compressed streams
  if (chunks.length === 0) {
    extractFromContentStream(latin);
  }

  return chunks
    .join("\n")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F\u20A6]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface ScanExtractResult {
  scanStatus: "clean" | "infected" | "failed";
  scanNote: string;
  extractedText: string;
  extractionQuality: "high" | "low" | "unreadable";
  parsedProfile: ParsedCvProfile | null;
}

/**
 * Local AV stub + structural validator + text extractor.
 * Production deployments can swap in a ClamAV / cloud AV scanner adapter here.
 */
export async function scanAndExtractDocument(
  buffer: Buffer,
  detectedMime: string
): Promise<ScanExtractResult> {
  const asciiView = buffer.toString("latin1");

  // 1. EICAR test virus signature check
  if (asciiView.includes(EICAR_SIGNATURE)) {
    return {
      scanStatus: "infected",
      scanNote: "Malware signature detected (EICAR test pattern). File quarantined and blocked.",
      extractedText: "",
      extractionQuality: "unreadable",
      parsedProfile: null,
    };
  }

  // 2. Active-content checks
  if (detectedMime === MIME_PDF) {
    if (/\/(JavaScript|JS|Launch)\b/.test(asciiView)) {
      return {
        scanStatus: "infected",
        scanNote: "Active script or launch action detected inside PDF. File restricted.",
        extractedText: "",
        extractionQuality: "unreadable",
        parsedProfile: null,
      };
    }

    const extractedText = extractPdfText(buffer);
    if (extractedText.includes(EICAR_SIGNATURE)) {
      return {
        scanStatus: "infected",
        scanNote: "Malware signature detected inside extracted PDF stream (EICAR test pattern). File quarantined.",
        extractedText: "",
        extractionQuality: "unreadable",
        parsedProfile: null,
      };
    }
    const readableLen = extractedText.replace(/\s+/g, "").length;
    const extractionQuality =
      readableLen >= 100 ? "high" : readableLen >= 25 ? "low" : "unreadable";

    return {
      scanStatus: "clean",
      scanNote: "Structural and signature scan passed (PDF).",
      extractedText,
      extractionQuality,
      parsedProfile: extractionQuality === "unreadable" ? null : parseCvTextToProfile(extractedText),
    };
  }

  if (detectedMime === MIME_DOCX) {
    try {
      const zip = await JSZip.loadAsync(buffer);
      if (zip.files["word/vbaProject.bin"] || Object.keys(zip.files).some((k) => k.endsWith(".bin") && k.includes("vba"))) {
        return {
          scanStatus: "infected",
          scanNote: "Embedded VBA macro detected inside DOCX. File restricted.",
          extractedText: "",
          extractionQuality: "unreadable",
          parsedProfile: null,
        };
      }
      const res = await mammoth.extractRawText({ buffer });
      const extractedText = (res.value || "").trim();
      if (extractedText.includes(EICAR_SIGNATURE)) {
        return {
          scanStatus: "infected",
          scanNote: "Malware signature detected inside DOCX text stream (EICAR test pattern). File quarantined.",
          extractedText: "",
          extractionQuality: "unreadable",
          parsedProfile: null,
        };
      }
      const readableLen = extractedText.replace(/\s+/g, "").length;
      const extractionQuality =
        readableLen >= 100 ? "high" : readableLen >= 25 ? "low" : "unreadable";

      return {
        scanStatus: "clean",
        scanNote: "Structural and signature scan passed (DOCX).",
        extractedText,
        extractionQuality,
        parsedProfile: extractionQuality === "unreadable" ? null : parseCvTextToProfile(extractedText),
      };
    } catch (err) {
      return {
        scanStatus: "failed",
        scanNote: `DOCX extraction error: ${err instanceof Error ? err.message : "unknown"}`,
        extractedText: "",
        extractionQuality: "unreadable",
        parsedProfile: null,
      };
    }
  }

  return {
    scanStatus: "failed",
    scanNote: "Unsupported document format.",
    extractedText: "",
    extractionQuality: "unreadable",
    parsedProfile: null,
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

  // Strip email addresses
  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]");

  // Strip international & Nigerian phone numbers
  text = text.replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3,4}\)?[\s.-]?){2,3}\d{3,4}/g, (m) => {
    const digits = m.replace(/\D/g, "");
    return digits.length >= 9 && digits.length <= 15 ? "[REDACTED_PHONE]" : m;
  });

  // Strip demographic lines (age, DOB, gender, nationality, religion, marital status)
  text = text.replace(
    /^(?:\s*(?:date of birth|dob|age|gender|sex|nationality|state of origin|religion|marital status|passport|nin|bvn)\s*[:\-].*)$/gim,
    "[REDACTED_DEMOGRAPHIC]"
  );

  // Strip candidate full name tokens (only multi-char name parts)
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
