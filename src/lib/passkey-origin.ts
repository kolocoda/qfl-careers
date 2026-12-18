import type { NextRequest } from "next/server";
import { AuthError } from "./auth";
import { getAppOrigin, getAppEnv } from "./env";

export const SETUP_COOKIE = "qfl_staff_setup";
export const CHALLENGE_COOKIE = "qfl_passkey_challenge";

export function checkStaffOrigin(req: NextRequest) {
  const expected = new URL(getAppOrigin());
  const local = getAppEnv() === "development" && expected.hostname === "localhost" && expected.protocol === "http:";
  if ((!local && expected.protocol !== "https:") || req.headers.get("origin") !== expected.origin) {
    throw new AuthError(403, "INVALID_ORIGIN", "Use the configured careers site to sign in.");
  }
  return { origin: expected.origin, rpID: expected.hostname };
}
