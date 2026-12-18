#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

function runStep(title, command, args) {
  console.log(`\n==> ${title}`);
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    console.error(`Failed to execute ${command}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`\n[FAILED] ${title} exited with code ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

function shannonEntropy(str) {
  const counts = new Map();
  for (const ch of str) counts.set(ch, (counts.get(ch) || 0) + 1);
  let entropy = 0;
  for (const c of counts.values()) {
    const p = c / str.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function runFallbackSecretScan() {
  console.warn("\n[WARN] gitleaks CLI not found. Running fallback tracked-file secret & entropy scan.");
  console.warn("Install gitleaks for full parity with GitHub Actions: brew install gitleaks");
  const ls = spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf8" });
  if (ls.status !== 0) process.exit(1);

  const secretPatterns = [
    /\bsk-(?:proj-|live-)?[A-Za-z0-9_-]{20,}\b/,
    /\bre_[A-Za-z0-9_]{20,}\b/,
    /\bghp_[A-Za-z0-9]{20,}\b/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  ];
  const assignPattern = /(?:password|secret|token|api[_-]?key)\s*[:=]\s*["']([A-Za-z0-9_+/=-]{16,})["']/gi;

  const findings = [];
  for (const rel of ls.stdout.split("\n").filter(Boolean)) {
    if (rel === "pnpm-lock.yaml" || rel.endsWith(".png") || rel.endsWith(".jpg") || rel.endsWith(".woff2") || rel.endsWith(".pdf")) {
      continue;
    }
    const full = path.join(root, rel);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, "utf8");
    const lines = content.split("\n");
    lines.forEach((line, idx) => {
      for (const pat of secretPatterns) {
        if (pat.test(line)) {
          findings.push(`${rel}:${idx + 1} matched known token pattern`);
        }
      }
      assignPattern.lastIndex = 0;
      let m;
      while ((m = assignPattern.exec(line)) !== null) {
        const val = m[1];
        if (!/example|sample|placeholder|REDACTED|Qfl/i.test(val) && shannonEntropy(val) >= 3.5) {
          findings.push(`${rel}:${idx + 1} high-entropy literal assignment`);
        }
      }
    });
  }

  if (findings.length > 0) {
    console.error("\n[FAILED] Potential secret leaks detected:");
    for (const f of findings) console.error(" -", f);
    process.exit(1);
  }
  console.log("Fallback secret scan passed (0 leaks).");
}

// 1. Secret scanning (Gitleaks git history + working tree)
const hasGitleaks = spawnSync("which", ["gitleaks"], { encoding: "utf8" }).status === 0;
if (hasGitleaks) {
  runStep("Secret Scan (Gitleaks git history)", "gitleaks", [
    "detect",
    "--source",
    ".",
    "--redact",
    "--verbose",
  ]);
  runStep("Secret Scan (Gitleaks working tree)", "gitleaks", [
    "detect",
    "--source",
    ".",
    "--no-git",
    "--redact",
    "--verbose",
  ]);
} else {
  runFallbackSecretScan();
}

// 2. Dependency vulnerability audit (high & critical)
runStep("Dependency Vulnerability Audit (pnpm audit --audit-level=high)", "pnpm", [
  "audit",
  "--audit-level=high",
]);

// 3. TypeScript check
runStep("TypeScript Typecheck", "pnpm", ["typecheck"]);

// 4. Security & acceptance test suite
runStep("Security & Acceptance Test Suite", "pnpm", ["test"]);

console.log("\nAll local pre-push security checks passed.");
