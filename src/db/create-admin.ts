import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "./client";
import { staffPasskeys, systemSettings, users } from "./schema";
import { hashPassword, newId, randomToken } from "@/lib/crypto";
import { createStaffAccount } from "@/services/staff-access";
import { validateNewPassword } from "@/lib/security/password-policy";

function loadDotEnvLocalIfPresent() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!m) continue;
    const key = m[1];
    if (process.env[key]) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}

loadDotEnvLocalIfPresent();

/**
 * Bootstraps a clean production database with default non-demo system settings
 * and a single Super Admin account (idempotent by email).
 *
 * Usage:
 *   ADMIN_EMAIL="admin@quantumforgelabs.com" \
 *   ADMIN_NAME="Super Admin" \
 *   ADMIN_PASSWORD="<strong-password>" \
 *   pnpm db:create-admin
 */
async function main() {
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const name = (process.env.ADMIN_NAME || "Quantum Forge Super Admin").trim();
  const generated = !process.env.ADMIN_PASSWORD;
  if (generated && !process.stdout.isTTY) {
    throw new Error("Supply ADMIN_PASSWORD as a one-time secret when provisioning without a private terminal.");
  }
  const password = process.env.ADMIN_PASSWORD || randomToken(16);

  if (!email || !email.includes("@")) {
    throw new Error("ADMIN_EMAIL is required (e.g. ADMIN_EMAIL=admin@quantumforgelabs.com).");
  }
  const pwCheck = validateNewPassword(password, email);
  if (!pwCheck.valid) {
    throw new Error(`ADMIN_PASSWORD policy check failed: ${pwCheck.reason}`);
  }

  const db = await getDb();

  // Seed baseline non-demo system settings (idempotent)
  const defaultSettings: [string, unknown][] = [
    ["privacy_notice_version", "2026-12-15-v1"],
    ["retention_months_application", 12],
    ["retention_months_interest", 12],
    ["ai_monthly_budget_cents", 50000],
    ["ai_per_app_token_limit", 12000],
    ["vendor_brief_public_enabled", false],
    ["support_email", process.env.EMAIL_REPLY_TO || "careers-support@quantumforgelabs.com"],
  ];
  for (const [key, value] of defaultSettings) {
    await db.insert(systemSettings).values({ key, value }).onConflictDoNothing();
  }

  const passwordHash = hashPassword(password);
  const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);

  const temporaryPasswordUntil = new Date(Date.now() + 24 * 60 * 60_000);
  if (existing.length > 0) {
    const admin = existing[0];
    const [key] = await db.select({ id: staffPasskeys.id }).from(staffPasskeys).where(eq(staffPasskeys.userId, admin.id));
    if (key || !admin.isActive || admin.role !== "admin" || admin.invitedBy || !admin.temporaryPasswordUntil) {
      throw new Error("Account already exists. Use staff settings or the administrator recovery flow.");
    }
    await db.update(users).set({
      passwordHash, temporaryPasswordUntil, mfaRequired: true, setupTokenHash: null, setupExpiresAt: null,
      mfaCodeHash: null, mfaCodeExpiresAt: null, failedLoginCount: 0, lockedUntil: null, updatedAt: new Date(),
    }).where(eq(users.id, admin.id));
    console.log(`Refreshed initial administrator setup for ${email}`);
  } else {
    const invitation = await createStaffAccount({
      id: newId("usr"),
      email,
      name,
      role: "admin",
      passwordHash,
      temporaryPasswordUntil,
      mfaRequired: true,
      isActive: true,
      canPublish: true,
      canDecide: true,
      canExport: true,
      canViewCv: true,
      canApproveRubric: true,
      allRequisitionsAccess: true,
      canUseIntelligence: true,
      canViewAllIntelligence: true,
      canManageAiModels: true,
      canViewAllAiUsage: true,
      canViewAegis: true,
      canManageAegis: true,
    });
    console.log(`Created Super Admin account: ${email}`);
    console.log(invitation.message);
  }

  if (generated) process.stdout.write(`Single-use temporary password (24 hours): ${password}\n`);
  await closeDb();
}

main().catch((err) => {
  console.error("Admin bootstrap failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
