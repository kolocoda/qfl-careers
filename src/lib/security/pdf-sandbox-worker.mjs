#!/usr/bin/env node
/**
 * Isolated PDF Validation & Text Extraction Sandbox Worker (Phase 2.2 / 2.4).
 * Executed in a separate child process with empty environment (zero secrets),
 * capped heap (--max-old-space-size=128), and strict wall-clock kill timeout.
 *
 * Reads raw PDF bytes from stdin, writes a single JSON result object to stdout.
 */
import zlib from "zlib";

const MAX_BYTES = Number(process.argv[2] || 5 * 1024 * 1024);
const MAX_PAGES = 50;
const MAX_OBJECTS = 2500;
const MAX_FILTER_CHAIN = 4;
const MAX_STREAM_INFLATE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_INFLATE_BYTES = 15 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 40;
const MAX_EXTRACTED_CHARS = 100_000;

const EICAR_SIGNATURE =
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

// Active/dangerous PDF name tokens after decoding #xx hex escapes
const FORBIDDEN_ACTIVE_TOKENS = [
  "JavaScript",
  "JS",
  "OpenAction",
  "AA",
  "Launch",
  "EmbeddedFile",
  "EmbeddedFiles",
  "RichMedia",
  "Movie",
  "Sound",
  "XFA",
  "SubmitForm",
  "ImportData",
  "GoToR",
  "GoToE",
];

function decodePdfHexNames(latin) {
  // Normalise PDF name tokens containing #xx hex escapes (e.g. /#4a#53 -> /JS)
  return latin.replace(/\/([A-Za-z0-9_#.-]{2,80})/g, (full, name) => {
    if (!name.includes("#")) return full;
    const decoded = name.replace(/#([0-9a-fA-F]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
    return `/${decoded}`;
  });
}

function decodePdfLiteralString(raw) {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, " ")
    .replace(/\\t/g, " ")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function inspectAndExtract(buffer) {
  if (buffer.length === 0) {
    return { ok: false, code: "EMPTY_FILE", reason: "Uploaded PDF is empty.", suspicious: false };
  }
  if (buffer.length > MAX_BYTES) {
    return { ok: false, code: "FILE_TOO_LARGE", reason: "File exceeds maximum allowed size.", suspicious: false };
  }

  // Magic header MUST start at byte offset 0 (reject polyglots with prepended data)
  const head = buffer.subarray(0, 16).toString("latin1");
  const versionMatch = head.match(/^%PDF-(1\.[0-7]|2\.0)[\r\n]/);
  if (!versionMatch) {
    const hasLaterPdf = buffer.indexOf("%PDF-") > 0;
    return {
      ok: false,
      code: hasLaterPdf ? "PDF_POLYGLOT" : "INVALID_PDF_HEADER",
      reason: hasLaterPdf
        ? "Rejected polyglot file: unexpected data precedes %PDF- header."
        : "File does not begin with a valid %PDF-1.x or %PDF-2.0 header.",
      suspicious: true,
    };
  }

  const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString("latin1");
  if (!tail.includes("%%EOF")) {
    return {
      ok: false,
      code: "TRUNCATED_PDF",
      reason: "PDF is truncated or corrupt (missing %%EOF trailer).",
      suspicious: true,
    };
  }

  const rawLatin = buffer.toString("latin1");
  if (rawLatin.includes(EICAR_SIGNATURE)) {
    return {
      ok: false,
      code: "MALWARE_EICAR",
      reason: "Malware signature detected (EICAR test pattern).",
      suspicious: true,
      malware: true,
    };
  }

  // Normalise obfuscated #xx PDF names before inspecting structure
  const normalized = decodePdfHexNames(rawLatin);

  // Check encryption / password protection
  if (/\/Encrypt\b/.test(normalized)) {
    return {
      ok: false,
      code: "ENCRYPTED_PDF",
      reason: "Encrypted or password-protected PDFs are not permitted.",
      suspicious: true,
    };
  }

  // Structural sanity: require objects & xref/XRef
  const objMatches = normalized.match(/\b\d+\s+\d+\s+obj\b/g) || [];
  if (objMatches.length === 0) {
    return {
      ok: false,
      code: "MALFORMED_PDF",
      reason: "PDF structure is invalid (no PDF objects found).",
      suspicious: true,
    };
  }
  if (objMatches.length > MAX_OBJECTS) {
    return {
      ok: false,
      code: "PDF_OBJECT_LIMIT",
      reason: `PDF exceeds maximum object count (${MAX_OBJECTS}).`,
      suspicious: true,
    };
  }
  const hasXref = /\bxref\b/.test(normalized) || /\/Type\s*\/XRef\b/.test(normalized);
  if (!hasXref) {
    return {
      ok: false,
      code: "MALFORMED_XREF",
      reason: "PDF cross-reference table is missing or malformed.",
      suspicious: true,
    };
  }

  // Page count limit
  const pageObjs = normalized.match(/\/Type\s*\/Page\b(?!s)/g) || [];
  const countMatches = Array.from(normalized.matchAll(/\/Count\s+(\d+)/g)).map((m) => Number(m[1]));
  const pageCount = Math.max(pageObjs.length, countMatches.length > 0 ? Math.max(...countMatches) : 0, 1);
  if (pageCount > MAX_PAGES) {
    return {
      ok: false,
      code: "PDF_PAGE_LIMIT",
      reason: `PDF exceeds maximum page limit (${MAX_PAGES} pages).`,
      suspicious: true,
    };
  }

  // Active & dangerous content scan (on normalized hex-decoded names)
  for (const token of FORBIDDEN_ACTIVE_TOKENS) {
    const re = new RegExp(`\\/${token}(?![A-Za-z0-9_])`);
    if (re.test(normalized)) {
      return {
        ok: false,
        code: "ACTIVE_PDF_CONTENT",
        reason: `Active or dangerous PDF content blocked (/${token}).`,
        matchedToken: `/${token}`,
        suspicious: true,
      };
    }
  }

  // Inspect /URI actions (both literal strings with balanced parens and <hex> strings) for non-http(s) schemes
  const uriLiteralMatches = normalized.matchAll(/\/URI\s*\(((?:\\.|[^()\\]|\([^()]*\))*)\)/g);
  for (const m of uriLiteralMatches) {
    const uri = decodePdfLiteralString(m[1]).trim();
    if (uri && !/^https?:\/\//i.test(uri) && !/^mailto:/i.test(uri)) {
      return {
        ok: false,
        code: "UNSAFE_PDF_URI",
        reason: "PDF contains a /URI action with a non-HTTP(S) scheme.",
        matchedToken: "/URI",
        suspicious: true,
      };
    }
  }
  const uriHexMatches = normalized.matchAll(/\/URI\s*<([0-9a-fA-F\s]+)>/g);
  for (const m of uriHexMatches) {
    const hex = m[1].replace(/\s+/g, "");
    const uri = Buffer.from(hex, "hex").toString("utf8").trim();
    if (uri && !/^https?:\/\//i.test(uri) && !/^mailto:/i.test(uri)) {
      return {
        ok: false,
        code: "UNSAFE_PDF_URI",
        reason: "PDF contains a hex-encoded /URI action with a non-HTTP(S) scheme.",
        matchedToken: "/URI",
        suspicious: true,
      };
    }
  }

  // Check deeply nested /Filter arrays (decompression bomb / parser DoS pattern)
  const filterArrays = normalized.matchAll(/\/Filter\s*\[([^\]]+)\]/g);
  for (const m of filterArrays) {
    const filters = m[1].match(/\/[A-Za-z0-9]+/g) || [];
    if (filters.length > MAX_FILTER_CHAIN) {
      return {
        ok: false,
        code: "PDF_FILTER_CHAIN_LIMIT",
        reason: `PDF stream filter chain depth exceeds maximum (${MAX_FILTER_CHAIN}).`,
        suspicious: true,
      };
    }
  }

  // Decompress streams with strict size & compression-ratio caps + extract text (ASCII literal & hex/UTF-16)
  const chunks = [];
  const decodePdfHexString = (hexRaw) => {
    const clean = hexRaw.replace(/[^0-9A-Fa-f]/g, "");
    if (!clean) return "";
    const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
    const buf = Buffer.from(padded, "hex");
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      let out = "";
      for (let i = 2; i + 1 < buf.length; i += 2) {
        out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
      }
      return out;
    }
    // Heuristic for UTF-16BE without BOM (common in Word/Docs CID streams: 0x00 0x41 0x00 0x42)
    if (buf.length >= 4 && buf.length % 2 === 0) {
      let zeroEven = 0;
      for (let i = 0; i < buf.length; i += 2) {
        if (buf[i] === 0x00) zeroEven++;
      }
      if (zeroEven / (buf.length / 2) > 0.7) {
        let out = "";
        for (let i = 0; i + 1 < buf.length; i += 2) {
          out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
        }
        return out;
      }
    }
    return buf.toString("latin1");
  };

  const extractFromContent = (content) => {
    for (const m of content.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g)) {
      chunks.push(decodePdfLiteralString(m[1]));
    }
    for (const m of content.matchAll(/<([0-9A-Fa-f\s]{2,4000})>\s*Tj/g)) {
      const dec = decodePdfHexString(m[1]);
      if (dec.trim()) chunks.push(dec);
    }
    for (const arr of content.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
      let line = "";
      for (const token of arr[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9A-Fa-f\s]{2,4000})>/g)) {
        if (token[1] !== undefined) line += decodePdfLiteralString(token[1]);
        else if (token[2] !== undefined) line += decodePdfHexString(token[2]);
      }
      if (line.trim()) chunks.push(line);
    }
  };

  let totalInflated = 0;
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(rawLatin)) !== null) {
    const rawStream = match[1];
    const headerBefore = normalized.slice(Math.max(0, match.index - 240), match.index);
    let decoded = rawStream;

    if (headerBefore.includes("/FlateDecode")) {
      const compressedBuf = Buffer.from(rawStream, "latin1");
      if (totalInflated >= MAX_TOTAL_INFLATE_BYTES) {
        return {
          ok: false,
          code: "PDF_DECOMPRESSION_BOMB",
          reason: "PDF decompressed stream size exceeds safety cap.",
          suspicious: true,
        };
      }
      try {
        const remaining = Math.min(MAX_STREAM_INFLATE_BYTES, MAX_TOTAL_INFLATE_BYTES - totalInflated);
        const inflated = zlib.inflateSync(compressedBuf, { maxOutputLength: remaining });
        totalInflated += inflated.length;
        if (inflated.length > 64 * 1024 && compressedBuf.length > 0 && inflated.length / compressedBuf.length > MAX_COMPRESSION_RATIO) {
          return {
            ok: false,
            code: "PDF_DECOMPRESSION_BOMB",
            reason: "PDF compression ratio exceeds safety threshold (potential decompression bomb).",
            suspicious: true,
          };
        }
        decoded = inflated.toString("latin1");
      } catch (err) {
        const msg = err && err.code ? String(err.code) : "";
        if (msg === "ERR_BUFFER_TOO_LARGE" || String(err?.message || "").includes("maxOutputLength")) {
          return {
            ok: false,
            code: "PDF_DECOMPRESSION_BOMB",
            reason: "PDF stream expansion exceeded safety limit (decompression bomb blocked).",
            suspicious: true,
          };
        }
        continue;
      }

      // Check decompressed stream contents for EICAR or hidden active tokens
      if (decoded.includes(EICAR_SIGNATURE)) {
        return {
          ok: false,
          code: "MALWARE_EICAR",
          reason: "Malware signature detected inside decompressed PDF stream (EICAR).",
          suspicious: true,
          malware: true,
        };
      }
      const normDecoded = decodePdfHexNames(decoded);
      for (const token of ["JavaScript", "JS", "Launch", "OpenAction", "EmbeddedFile"]) {
        if (new RegExp(`\\/${token}(?![A-Za-z0-9_])`).test(normDecoded)) {
          return {
            ok: false,
            code: "ACTIVE_PDF_CONTENT",
            reason: `Hidden active PDF content detected inside compressed stream (/${token}).`,
            matchedToken: `/${token}`,
            suspicious: true,
          };
        }
      }
    }

    extractFromContent(decoded);
  }

  if (chunks.length === 0) {
    extractFromContent(rawLatin);
  }

  const extractedText = chunks
    .join("\n")
    .replace(/\u0000/g, "")
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F\u20A6]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_EXTRACTED_CHARS);

  if (extractedText.includes(EICAR_SIGNATURE)) {
    return {
      ok: false,
      code: "MALWARE_EICAR",
      reason: "Malware signature detected in extracted text (EICAR).",
      suspicious: true,
      malware: true,
    };
  }

  return {
    ok: true,
    pdfVersion: versionMatch[1],
    pageCount,
    objectCount: objMatches.length,
    extractedText,
  };
}

const inputChunks = [];
process.stdin.on("data", (chunk) => inputChunks.push(chunk));
process.stdin.on("end", () => {
  try {
    const buffer = Buffer.concat(inputChunks);
    const result = inspectAndExtract(buffer);
    process.stdout.write(JSON.stringify(result));
  } catch (err) {
    process.stdout.write(
      JSON.stringify({
        ok: false,
        code: "SANDBOX_PARSE_ERROR",
        reason: err instanceof Error ? err.message : "PDF sandbox parsing error",
        suspicious: true,
      })
    );
  }
});
