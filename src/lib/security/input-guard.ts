import { NextRequest } from "next/server";
import { z } from "zod";
import { inspectPayloadForAttacks } from "./inspector";

export const MAX_JSON_BODY_BYTES = 256 * 1024; // 256 KB global JSON cap
export const MAX_JSON_DEPTH = 12;
export const MAX_ARRAY_LENGTH = 200;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export class InputSecurityError extends Error {
  status: number;
  code: string;
  eventType?: string;
  matchedRule?: string;
  payloadExcerpt?: string;
  fields?: Record<string, string>;

  constructor(
    status: number,
    code: string,
    message: string,
    opts?: {
      eventType?: string;
      matchedRule?: string;
      payloadExcerpt?: string;
      fields?: Record<string, string>;
    }
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.eventType = opts?.eventType;
    this.matchedRule = opts?.matchedRule;
    this.payloadExcerpt = opts?.payloadExcerpt;
    this.fields = opts?.fields;
  }
}

/**
 * Normalises a string to Unicode NFC and strips null bytes + non-whitespace ASCII control chars.
 */
export function normalizeCleanString(input: string): string {
  return input
    .normalize("NFC")
    .replace(/\u0000/g, "")
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

/**
 * Recursively sanitises untrusted parsed JSON:
 * - Normalises strings (Unicode NFC, strips null bytes and control characters)
 * - Blocks prototype pollution keys (__proto__, constructor, prototype)
 * - Enforces maximum nesting depth and maximum array length
 */
export function sanitizeUntrustedValue(value: unknown, depth = 0, maxArrayLen = MAX_ARRAY_LENGTH): unknown {
  if (depth > MAX_JSON_DEPTH) {
    throw new InputSecurityError(400, "PAYLOAD_TOO_DEEP", "Request payload exceeds maximum nesting depth.");
  }
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return normalizeCleanString(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > maxArrayLen) {
      throw new InputSecurityError(400, "ARRAY_TOO_LARGE", "Request array exceeds maximum permitted length.");
    }
    return value.map((item) => sanitizeUntrustedValue(item, depth + 1, maxArrayLen));
  }
  if (typeof value === "object") {
    const cleaned: Record<string, unknown> = Object.create(null);
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > 150) {
      throw new InputSecurityError(400, "OBJECT_TOO_WIDE", "Request object has too many keys.");
    }
    for (const [rawKey, rawVal] of entries) {
      const key = normalizeCleanString(rawKey);
      if (FORBIDDEN_KEYS.has(key) || key.startsWith("$")) {
        throw new InputSecurityError(
          400,
          "FORBIDDEN_KEY",
          "Invalid request payload.",
          {
            eventType: "other",
            matchedRule: key.startsWith("$") ? "nosql_operator_key" : "prototype_pollution_key",
            payloadExcerpt: key.slice(0, 64),
          }
        );
      }
      cleaned[key] = sanitizeUntrustedValue(rawVal, depth + 1, maxArrayLen);
    }
    // Convert back to plain object so Zod strict() works cleanly
    return { ...cleaned };
  }
  return value;
}

/**
 * Checks JSON Content-Type, enforces maximum byte size, parses & sanitises JSON,
 * runs secondary injection inspection, and validates against a strict Zod schema.
 */
export async function parseStrictJson<T extends z.ZodTypeAny>(
  req: NextRequest,
  schema: T,
  options?: {
    maxBytes?: number;
    skipInjectionScanFields?: string[];
    skipInjectionScan?: boolean;
  }
): Promise<z.infer<T>> {
  const maxBytes = options?.maxBytes ?? MAX_JSON_BODY_BYTES;
  const contentType = (req.headers.get("content-type") || "").toLowerCase();
  if (contentType && !contentType.includes("application/json") && !contentType.includes("text/plain")) {
    throw new InputSecurityError(415, "UNSUPPORTED_CONTENT_TYPE", "Expected application/json content type.");
  }

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new InputSecurityError(413, "PAYLOAD_TOO_LARGE", "Request body exceeds size limit.");
    }
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    throw new InputSecurityError(400, "INVALID_BODY", "Unable to read request body.");
  }

  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    throw new InputSecurityError(413, "PAYLOAD_TOO_LARGE", "Request body exceeds size limit.");
  }

  // Quick check for raw prototype-pollution key literals before JSON.parse discards __proto__
  if (/"(__proto__|constructor|prototype)"\s*:/.test(rawText)) {
    throw new InputSecurityError(400, "FORBIDDEN_KEY", "Invalid request payload.", {
      eventType: "other",
      matchedRule: "prototype_pollution_raw_key",
      payloadExcerpt: "Forbidden object key",
    });
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = rawText.trim() ? JSON.parse(rawText) : {};
  } catch {
    throw new InputSecurityError(400, "INVALID_JSON", "Malformed JSON request body.");
  }

  const cleaned = sanitizeUntrustedValue(parsedRaw);

  if (!options?.skipInjectionScan) {
    const hit = inspectPayloadForAttacks(cleaned, {
      ignoreKeys: options?.skipInjectionScanFields,
    });
    if (hit) {
      throw new InputSecurityError(400, "MALICIOUS_INPUT_BLOCKED", "Invalid request payload.", {
        eventType: hit.eventType,
        matchedRule: hit.ruleId,
        payloadExcerpt: hit.excerpt,
      });
    }
  }

  const result = schema.safeParse(cleaned);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      fields[issue.path.join(".") || "body"] = issue.message;
    }
    throw new InputSecurityError(400, "VALIDATION_FAILED", "Invalid request payload.", { fields });
  }

  return result.data;
}

/**
 * Parses and strictly validates URL query parameters using a Zod schema + injection inspection.
 */
export function parseStrictQuery<T extends z.ZodTypeAny>(
  req: NextRequest,
  schema: T,
  options?: { skipInjectionScanKeys?: string[] }
): z.infer<T> {
  const rawObj: Record<string, string> = {};
  for (const [k, v] of req.nextUrl.searchParams.entries()) {
    const cleanKey = normalizeCleanString(k);
    if (FORBIDDEN_KEYS.has(cleanKey) || cleanKey.startsWith("$")) {
      throw new InputSecurityError(400, "FORBIDDEN_KEY", "Invalid query parameters.", {
        eventType: "other",
        matchedRule: "prototype_pollution_query_key",
        payloadExcerpt: cleanKey,
      });
    }
    rawObj[cleanKey] = normalizeCleanString(v);
  }

  const hit = inspectPayloadForAttacks(rawObj, { ignoreKeys: options?.skipInjectionScanKeys });
  if (hit) {
    throw new InputSecurityError(400, "MALICIOUS_INPUT_BLOCKED", "Invalid query parameters.", {
      eventType: hit.eventType,
      matchedRule: hit.ruleId,
      payloadExcerpt: hit.excerpt,
    });
  }

  const result = schema.safeParse(rawObj);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      fields[issue.path.join(".") || "query"] = issue.message;
    }
    throw new InputSecurityError(400, "VALIDATION_FAILED", "Invalid query parameters.", { fields });
  }
  return result.data;
}
