import { handleSchedule } from "@vercel/schedules";
import { runAegisSecurityScan } from "@/services/aegis-service";

export const runtime = "nodejs";

/**
 * Private Vercel Schedule target keeping AEGIS continuously scanning 24/7.
 * Runs automated security posture checks, dependency/runtime checks, and live service health every 15 min.
 */
export const POST = handleSchedule(async () => {
  await runAegisSecurityScan(null, "scheduled");
});
