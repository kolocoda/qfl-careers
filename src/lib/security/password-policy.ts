/**
 * Password policy following NIST SP 800-63B & OWASP ASVS Level 2 (Phase 3):
 * - Minimum length (12 chars) without arbitrary composition-rule theatre
 * - Breached / common password blocklist check
 */

const COMMON_BREACHED_PASSWORDS = new Set([
  "password1234",
  "123456789012",
  "qwertyuiop12",
  "admin1234567",
  "letmein12345",
  "welcome12345",
  "quantumforge",
  "quantumforgelabs",
  "passwordpassword",
  "iloveyou1234",
  "000000000000",
  "111111111111",
  "abcdefghijkl",
  "changeme1234",
  "qflcareers12",
]);

export function validateNewPassword(
  password: string,
  userEmail?: string
): { valid: boolean; reason?: string } {
  if (password.length < 12) {
    return { valid: false, reason: "Password must be at least 12 characters long." };
  }
  if (password.length > 128) {
    return { valid: false, reason: "Password must not exceed 128 characters." };
  }
  const low = password.toLowerCase().replace(/\s+/g, "");
  if (COMMON_BREACHED_PASSWORDS.has(low)) {
    return {
      valid: false,
      reason: "This password appears on breached-password lists. Choose a unique passphrase.",
    };
  }
  if (/^(.)\1{5,}$/.test(password)) {
    return { valid: false, reason: "Password is too repetitive. Use a stronger passphrase." };
  }
  if (userEmail) {
    const localPart = userEmail.split("@")[0]?.toLowerCase() || "";
    if (localPart.length >= 4 && low.includes(localPart)) {
      return { valid: false, reason: "Password must not contain your email username." };
    }
  }
  return { valid: true };
}
